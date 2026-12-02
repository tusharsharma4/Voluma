import { deleteDoc, deleteField, doc, getDoc, setDoc } from 'firebase/firestore';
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
    ? record.savedBookIds.filter((id): id is number => typeof id === 'number')
    : [];

  const readingProgress: Record<string, CloudReadingProgressEntry> = {};
  if (typeof record.readingProgress === 'object' && record.readingProgress !== null) {
    for (const [key, val] of Object.entries(record.readingProgress as Record<string, unknown>)) {
      if (typeof val === 'object' && val !== null) {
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

export async function mergeLocalAndCloudProfile(
  uid: string,
  localSavedIds: readonly number[],
  localProgressMap: Record<string, LastReadProgress>
): Promise<UserCloudProfile> {
  if (!db) {
    return {
      savedBookIds: [...localSavedIds],
      readingProgress: {},
    };
  }

  const userRef = doc(db, 'users', uid);
  const snapshot = await getDoc(userRef);
  const remote = snapshot.exists()
    ? normalizeCloudProfile(snapshot.data())
    : { savedBookIds: [], readingProgress: {} };

  // Union local & cloud saved IDs (cloud order preserved, local additions appended)
  const mergedSavedSet = new Set<number>([...remote.savedBookIds, ...localSavedIds]);
  const mergedSavedBookIds = [...mergedSavedSet];

  // Merge progress per bookId: most recent updatedAt wins
  const mergedProgress: Record<string, CloudReadingProgressEntry> = { ...remote.readingProgress };

  for (const [key, localEntry] of Object.entries(localProgressMap)) {
    const existing = mergedProgress[key];
    if (!existing || localEntry.updatedAt > existing.updatedAt) {
      mergedProgress[key] = {
        page: localEntry.currentPage,
        totalPages: localEntry.totalPages,
        spread: localEntry.currentSpread,
        totalSpreads: localEntry.totalSpreads,
        updatedAt: localEntry.updatedAt,
      };
    }
  }

  const merged: UserCloudProfile = {
    savedBookIds: mergedSavedBookIds,
    readingProgress: mergedProgress,
  };

  await setDoc(userRef, merged, { merge: true });
  return merged;
}

export async function saveCloudSavedBooks(
  uid: string,
  savedBookIds: readonly number[]
): Promise<void> {
  if (!db) return;
  const userRef = doc(db, 'users', uid);
  await setDoc(userRef, { savedBookIds: [...savedBookIds] }, { merge: true });
}

export async function saveCloudReadingProgress(
  uid: string,
  progress: LastReadProgress
): Promise<void> {
  if (!db || progress.bookId <= 0) return;
  const userRef = doc(db, 'users', uid);
  const entry: CloudReadingProgressEntry = {
    page: progress.currentPage,
    totalPages: progress.totalPages,
    spread: progress.currentSpread,
    totalSpreads: progress.totalSpreads,
    updatedAt: progress.updatedAt,
  };
  await setDoc(
    userRef,
    { readingProgress: { [String(progress.bookId)]: entry } },
    { merge: true }
  );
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
