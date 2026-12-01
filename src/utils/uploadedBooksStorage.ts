import type { BookEntry } from '../types/book';

const DB_NAME = 'voluma-local-library';
const DB_VERSION = 1;
const STORE_NAME = 'uploadedBooks';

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
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id' });
      }
    };
    request.onsuccess = () => resolve(request.result);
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

export async function saveUploadedBook(record: StoredUploadedBook): Promise<boolean> {
  let db: IDBDatabase | null = null;
  try {
    db = await openLibraryDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db!.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Failed to save uploaded book.'));
      tx.onabort = () => reject(tx.error ?? new Error('Storage transaction aborted.'));
    });
    return true;
  } catch {
    return false;
  } finally {
    db?.close();
  }
}

export async function listUploadedBooks(): Promise<UploadedBookSummary[]> {
  let db: IDBDatabase | null = null;
  try {
    db = await openLibraryDb();
    const records = await new Promise<StoredUploadedBook[]>((resolve, reject) => {
      const tx = db!.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).getAll();
      req.onsuccess = () => resolve((req.result as StoredUploadedBook[]) ?? []);
      req.onerror = () => reject(req.error ?? new Error('Failed to list uploaded books.'));
    });

    return records
      .filter((item) => item && typeof item.id === 'number' && item.book)
      .sort((a, b) => b.createdAt - a.createdAt)
      .map(toSummary);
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

export async function deleteUploadedBook(bookId: number): Promise<void> {
  let db: IDBDatabase | null = null;
  try {
    db = await openLibraryDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db!.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(bookId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Failed to delete saved book.'));
    });
  } catch {
    // Ignore storage cleanup errors
  } finally {
    db?.close();
  }
}

export async function clearAllUploadedBooks(): Promise<void> {
  let db: IDBDatabase | null = null;
  try {
    db = await openLibraryDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db!.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Failed to clear local library.'));
    });
  } catch {
    // Ignore storage cleanup errors
  } finally {
    db?.close();
  }
}
