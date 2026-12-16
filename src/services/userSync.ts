import { arrayRemove, arrayUnion, deleteDoc, deleteField, doc, onSnapshot, runTransaction, setDoc } from 'firebase/firestore';
import { db } from '../lib/firebase';
import type { LastReadProgress } from '../types/book';

export interface CloudReadingProgressEntry {
  page: number;
  totalPages: number;
  spread?: number;
  totalSpreads?: number;
  updatedAt: number;
}

export interface UserCloudProfile {
  savedBookIds: number[];
  readingProgress: Record<string, CloudReadingProgressEntry>;
}

function normalizeCloudProfile(data: unknown): UserCloudProfile {
  if (typeof data !== 'object' || data === null) {
    return { savedBookIds: [], readingProgress: {} };
  }
  const record = data as Record<string, unknown>;
  const savedBookIds = Array.isArray(record.savedBookIds)
    ? record.savedBookIds.filter((id): id is number => Number.isSafeInteger(id) && id > 0)
    : [];

  const readingProgress: Record<string, CloudReadingProgressEntry> = {};
  if (typeof record.readingProgress === 'object' && record.readingProgress !== null) {
    for (const [key, val] of Object.entries(record.readingProgress as Record<string, unknown>)) {
      if (/^[1-9]\d*$/.test(key) && typeof val === 'object' && val !== null) {
        const entry = val as Partial<CloudReadingProgressEntry>;
        if (typeof entry.page === 'number' && typeof entry.totalPages === 'number') {
          readingProgress[key] = {
            page: entry.page,
            totalPages: Math.max(1, entry.totalPages),
            spread: typeof entry.spread === 'number' ? entry.spread : undefined,
            totalSpreads: typeof entry.totalSpreads === 'number' ? entry.totalSpreads : undefined,
            updatedAt: typeof entry.updatedAt === 'number' ? entry.updatedAt : 0,
          };
        }
      }
    }
  }

  return { savedBookIds, readingProgress };
}

export function toLastReadProgress(
  bookId: number,
  entry: CloudReadingProgressEntry
): LastReadProgress {
  const totalPages = Math.max(1, entry.totalPages);
  const totalSpreads =
    entry.totalSpreads && entry.totalSpreads > 0
      ? entry.totalSpreads
      : Math.max(1, Math.ceil((totalPages + 1) / 2));
  const spread =
    entry.spread !== undefined
      ? entry.spread
      : entry.page <= 1
        ? 0
        : Math.min(totalSpreads - 1, Math.floor(entry.page / 2));

  return {
    bookId,
    currentSpread: spread,
    totalSpreads,
    currentPage: entry.page,
    totalPages,
    updatedAt: entry.updatedAt,
  };
}

export function watchCloudProfile(
  uid: string,
  onProfile: (profile: UserCloudProfile) => void,
  onError: () => void,
): () => void {
  if (!db) return () => {};
  return onSnapshot(doc(db, 'users', uid), { includeMetadataChanges: true }, (snapshot) => {
    if (!snapshot.metadata.fromCache && !snapshot.metadata.hasPendingWrites) {
      onProfile(normalizeCloudProfile(snapshot.data()));
    }
  }, onError);
}

function cloudProgress(progress: LastReadProgress): CloudReadingProgressEntry {
  return {
    page: progress.currentPage,
    totalPages: progress.totalPages,
    spread: progress.currentSpread,
    totalSpreads: progress.totalSpreads,
    updatedAt: progress.updatedAt,
  };
}

export async function importGuestReading(
  uid: string,
  savedIds: readonly number[],
  progress: readonly LastReadProgress[],
): Promise<void> {
  if (!db) throw new Error('Cloud sync unavailable');
  const userRef = doc(db, 'users', uid);
  await runTransaction(db, async (transaction) => {
    const current = normalizeCloudProfile((await transaction.get(userRef)).data());
    const newerProgress: Record<string, CloudReadingProgressEntry> = {};
    for (const entry of progress) {
      const existing = current.readingProgress[entry.bookId];
      if (entry.bookId > 0 && (!existing || entry.updatedAt > existing.updatedAt)) {
        newerProgress[entry.bookId] = cloudProgress(entry);
      }
    }
    const publicIds = savedIds.filter((id) => id > 0);
    if (!publicIds.length && !Object.keys(newerProgress).length) return;
    transaction.set(userRef, {
      ...(publicIds.length ? { savedBookIds: arrayUnion(...publicIds) } : {}),
      ...(Object.keys(newerProgress).length ? { readingProgress: newerProgress } : {}),
    }, { merge: true });
  });
}

export async function saveCloudBookChange(uid: string, bookId: number, saved: boolean): Promise<void> {
  if (!db) throw new Error('Cloud sync unavailable');
  await setDoc(doc(db, 'users', uid), {
    savedBookIds: saved ? arrayUnion(bookId) : arrayRemove(bookId),
  }, { merge: true });
}

export async function saveCloudReadingProgress(uid: string, progress: LastReadProgress, isActive: () => boolean): Promise<void> {
  if (!db || progress.bookId <= 0) return;
  const userRef = doc(db, 'users', uid);
  await runTransaction(db, async (transaction) => {
    const current = normalizeCloudProfile((await transaction.get(userRef)).data());
    if (isActive() && (current.readingProgress[progress.bookId]?.updatedAt ?? 0) < progress.updatedAt) {
      transaction.set(userRef, {
        readingProgress: { [String(progress.bookId)]: cloudProgress(progress) },
      }, { merge: true });
    }
  });
}

export async function deleteCloudReadingProgress(uid: string, bookId: number): Promise<void> {
  if (!db) return;
  const userRef = doc(db, 'users', uid);
  await setDoc(
    userRef,
    {
      readingProgress: {
        [String(bookId)]: deleteField(),
      },
    },
    { merge: true }
  );
}

export async function deleteCloudProfile(uid: string): Promise<void> {
  if (!db) return;
  const userRef = doc(db, 'users', uid);
  await deleteDoc(userRef);
}
