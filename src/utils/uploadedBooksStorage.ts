import type { BookEntry } from '../types/book';

const DB_NAME = 'voluma-local-library';
const DB_VERSION = 2;
const STORE_NAME = 'uploadedBooks';
const SUMMARY_STORE = 'uploadedBookSummaries';

let localIdCounter = 0;

export function createLocalBookId(): number {
  localIdCounter = (localIdCounter + 1) % 1000;
  return -(Date.now() * 1000 + localIdCounter);
}

export interface StoredUploadedBook {
  id: number;
  kind: 'pdf' | 'txt';
  fileName: string;
  fileSize: number;
  createdAt: number;
  book: BookEntry;
  pdfData?: ArrayBuffer;
  txtContent?: string;
}

export interface UploadedBookSummary {
  id: number;
  kind: 'pdf' | 'txt';
  fileName: string;
  fileSize: number;
  createdAt: number;
  book: BookEntry;
}

function openLibraryDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof window === 'undefined' || !('indexedDB' in window)) {
      reject(new Error('IndexedDB is unavailable in this browser.'));
      return;
    }

    const request = window.indexedDB.open(DB_NAME, DB_VERSION);
    let blocked = false;
    request.onblocked = () => {
      blocked = true;
      reject(new Error('Close other Voluma tabs and try again to update local library storage.'));
    };
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(SUMMARY_STORE)) {
        const summaries = db.createObjectStore(SUMMARY_STORE, { keyPath: 'id' });
        const cursorRequest = request.transaction!.objectStore(STORE_NAME).openCursor();
        cursorRequest.onsuccess = () => {
          const cursor = cursorRequest.result;
          if (!cursor) return;
          summaries.put(toSummary(cursor.value as StoredUploadedBook));
          cursor.continue();
        };
      }
    };
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => db.close();
      if (blocked) db.close();
      else resolve(db);
    };
    request.onerror = () => reject(request.error ?? new Error('Unable to open local library database.'));
  });
}

function toSummary(record: StoredUploadedBook): UploadedBookSummary {
  return {
    id: record.id,
    kind: record.kind,
    fileName: record.fileName,
    fileSize: record.fileSize,
    createdAt: record.createdAt,
    book: record.book,
  };
}

function transactionComplete(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error ?? new Error('Storage transaction aborted.'));
  });
}

export async function saveUploadedBook(record: StoredUploadedBook): Promise<void> {
  const db = await openLibraryDb();
  try {
    const tx = db.transaction([STORE_NAME, SUMMARY_STORE], 'readwrite');
    tx.objectStore(STORE_NAME).add(record);
    tx.objectStore(SUMMARY_STORE).add(toSummary(record));
    await transactionComplete(tx);
  } catch (error) {
    throw new Error('Could not save this book in browser storage. Free up space or check browser storage settings, then try again.', { cause: error });
  } finally {
    db.close();
  }
}

export async function updateUploadedBookThumbnail(
  upload: UploadedBookSummary,
  coverUrl: string,
): Promise<boolean> {
  const db = await openLibraryDb();
  try {
    const tx = db.transaction([STORE_NAME, SUMMARY_STORE], 'readwrite');
    const committed = transactionComplete(tx);
    const store = tx.objectStore(STORE_NAME);
    const request = store.get(upload.id);
    let updated = false;
    request.onsuccess = () => {
      const current = request.result as StoredUploadedBook | undefined;
      if (!current || current.createdAt !== upload.createdAt || current.fileName !== upload.fileName ||
          current.kind !== upload.kind || current.fileSize !== upload.fileSize ||
          current.book.contentUrl !== upload.book.contentUrl || current.book.coverUrl) return;
      const next = { ...current, book: { ...current.book, coverUrl } };
      store.put(next);
      tx.objectStore(SUMMARY_STORE).put(toSummary(next));
      updated = true;
    };
    await committed;
    return updated;
  } finally {
    db.close();
  }
}

export async function listUploadedBooks(): Promise<UploadedBookSummary[]> {
  let db: IDBDatabase | null = null;
  try {
    db = await openLibraryDb();
    const records = await new Promise<UploadedBookSummary[]>((resolve, reject) => {
      const tx = db!.transaction(SUMMARY_STORE, 'readonly');
      const req = tx.objectStore(SUMMARY_STORE).getAll();
      req.onsuccess = () => resolve((req.result as UploadedBookSummary[]) ?? []);
      req.onerror = () => reject(req.error ?? new Error('Failed to list uploaded books.'));
    });

    return records
      .filter((item) => item && typeof item.id === 'number' && item.book)
      .sort((a, b) => b.createdAt - a.createdAt);
  } catch {
    return [];
  } finally {
    db?.close();
  }
}

export async function getUploadedBookData(bookId: number): Promise<StoredUploadedBook | null> {
  let db: IDBDatabase | null = null;
  try {
    db = await openLibraryDb();
    const record = await new Promise<StoredUploadedBook | undefined>((resolve, reject) => {
      const tx = db!.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(bookId);
      req.onsuccess = () => resolve(req.result as StoredUploadedBook | undefined);
      req.onerror = () => reject(req.error ?? new Error('Failed to load saved book.'));
    });
    return record ?? null;
  } catch {
    return null;
  } finally {
    db?.close();
  }
}

async function removeUploads(bookId?: number): Promise<void> {
  const db = await openLibraryDb();
  try {
    const tx = db.transaction([STORE_NAME, SUMMARY_STORE], 'readwrite');
    for (const name of [STORE_NAME, SUMMARY_STORE]) {
      const store = tx.objectStore(name);
      if (bookId === undefined) store.clear();
      else store.delete(bookId);
    }
    await transactionComplete(tx);
  } finally {
    db.close();
  }
}

export function deleteUploadedBook(bookId: number): Promise<void> {
  return removeUploads(bookId);
}

export function clearAllUploadedBooks(): Promise<void> {
  return removeUploads();
}
