import { useCallback, useEffect, useLayoutEffect, useMemo, useReducer } from 'react';
import {
  deleteCloudReadingProgress, importGuestReading, saveCloudBookChange,
  saveCloudReadingProgress, toLastReadProgress, watchCloudProfile,
} from '../services/userSync';
import {
  readPendingProgress, readProgressMap, readSavedBookIds, writePendingProgress,
  writeProgressMap, writeSavedBookIds,
} from '../utils/readingStorage';
import type { LastReadProgress } from '../types/book';

function withSavedBook(ids: readonly number[], bookId: number, saved: boolean): number[] {
  const remaining = ids.filter((id) => id !== bookId);
  return saved ? [bookId, ...remaining] : remaining;
}

export function useReadingProfile(uid: string | undefined, loading: boolean) {
  const [, refresh] = useReducer((n: number) => n + 1, 0);
  const profile = useMemo(() => ({
    savedIds: loading ? [] : readSavedBookIds(uid),
    cloudSaved: loading || !uid ? [] : readSavedBookIds(uid).filter((id) => id > 0),
    cloudRevision: 0,
    cloudReady: !uid,
    pendingSaves: new Map<number, { saved: boolean }>(),
    progressMap: loading ? {} : readProgressMap(uid),
    unsynced: loading || !uid ? {} : readPendingProgress(uid),
    progressTimers: new Map<number, number>(),
    active: false,
    notice: null as string | null,
  }), [uid, loading]);

  useLayoutEffect(() => {
    profile.active = true;
    return () => {
      profile.active = false;
      for (const timer of profile.progressTimers.values()) window.clearTimeout(timer);
      profile.progressTimers.clear();
    };
  }, [profile]);

  const report = useCallback((message: string) => {
    if (!profile.active) return;
    profile.notice = message;
    refresh();
  }, [profile]);

  const displayCloudSaves = useCallback(() => {
    let saved = profile.cloudSaved;
    for (const [id, operation] of profile.pendingSaves) saved = withSavedBook(saved, id, operation.saved);
    const local = profile.savedIds.filter((id) => id < 0);
    profile.savedIds = [...local, ...saved];
    writeSavedBookIds([...local, ...profile.cloudSaved], uid);
    refresh();
  }, [profile, uid]);

  const queueProgress = useCallback((progress: LastReadProgress) => {
    if (!uid || !profile.active || progress.bookId < 1) return;
    const id = progress.bookId;
    window.clearTimeout(profile.progressTimers.get(id));
    const timer = window.setTimeout(() => {
      const stillPending = () => profile.active && profile.progressTimers.get(id) === timer;
      void saveCloudReadingProgress(uid, progress, stillPending).then(() => {
        if (!stillPending()) return;
        delete profile.unsynced[id];
        writePendingProgress(profile.unsynced, uid);
      }, () => {
        if (stillPending()) report('Could not sync reading progress. Turn a page or reopen Voluma to retry.');
      }).finally(() => {
        if (stillPending()) profile.progressTimers.delete(id);
      });
    }, 1500);
    profile.progressTimers.set(id, timer);
  }, [profile, report, uid]);

  useEffect(() => {
    if (!uid || loading) return;
    for (const entry of Object.values(profile.unsynced)) queueProgress(entry);
    return watchCloudProfile(uid, (cloud) => {
      if (!profile.active) return;
      profile.cloudSaved = cloud.savedBookIds;
      profile.cloudReady = true;
      profile.cloudRevision++;
      const progress = Object.fromEntries(Object.entries(profile.progressMap).filter(([, entry]) => entry.bookId < 0));
      for (const [id, entry] of Object.entries(cloud.readingProgress)) progress[id] = toLastReadProgress(Number(id), entry);
      for (const [id, entry] of Object.entries(profile.unsynced)) {
        if (entry.updatedAt > (progress[id]?.updatedAt ?? 0)) progress[id] = entry;
      }
      profile.progressMap = progress;
      writeProgressMap(progress, uid);
      displayCloudSaves();
    }, () => {
      if (!profile.active) return;
      profile.cloudReady = true;
      report('Cloud reading sync is unavailable. Reload to reconnect.');
    });
  }, [uid, loading, profile, report, displayCloudSaves, queueProgress]);

  function toggleSave(bookId: number): boolean | undefined {
    if (loading || !profile.active) return;
    const saved = !profile.savedIds.includes(bookId);
    if (uid && bookId > 0) {
      const operation = { saved };
      const revision = profile.cloudRevision;
      profile.pendingSaves.set(bookId, operation);
      displayCloudSaves();
      void saveCloudBookChange(uid, bookId, saved).then(() => {
        if (!profile.active || profile.pendingSaves.get(bookId) !== operation) return;
        if (revision === profile.cloudRevision) profile.cloudSaved = withSavedBook(profile.cloudSaved, bookId, saved);
        profile.pendingSaves.delete(bookId);
        displayCloudSaves();
      }, () => {
        if (!profile.active || profile.pendingSaves.get(bookId) !== operation) return;
        profile.pendingSaves.delete(bookId);
        displayCloudSaves();
        report('Could not sync that saved book. Try again.');
      });
    } else {
      profile.savedIds = withSavedBook(profile.savedIds, bookId, saved);
      if (uid) displayCloudSaves();
      else { writeSavedBookIds(profile.savedIds); refresh(); }
    }
    return saved;
  }

  const updateProgress = useCallback((progress: LastReadProgress) => {
    if (loading || !profile.active) return;
    const { bookId } = progress;
    const previous = profile.progressMap[bookId];
    if (previous?.currentPage === progress.currentPage && previous.totalPages === progress.totalPages &&
        previous.currentSpread === progress.currentSpread && previous.totalSpreads === progress.totalSpreads) return;
    profile.progressMap = { ...profile.progressMap, [bookId]: progress };
    writeProgressMap(profile.progressMap, uid);
    if (uid && bookId > 0) {
      profile.unsynced[bookId] = progress;
      writePendingProgress(profile.unsynced, uid);
      queueProgress(progress);
    }
    refresh();
  }, [loading, profile, queueProgress, uid]);

  async function removeProgress(bookId: number) {
    if (loading || !profile.active) return;
    window.clearTimeout(profile.progressTimers.get(bookId));
    profile.progressTimers.delete(bookId);
    if (uid && bookId > 0) {
      try { await deleteCloudReadingProgress(uid, bookId); }
      catch {
        const unsynced = profile.unsynced[bookId];
        if (unsynced) queueProgress(unsynced);
        report('Could not remove cloud reading progress. Try again.');
        return;
      }
      if (!profile.active) return;
      delete profile.unsynced[bookId];
      writePendingProgress(profile.unsynced, uid);
    }
    const next = { ...profile.progressMap };
    delete next[bookId];
    profile.progressMap = next;
    writeProgressMap(profile.progressMap, uid);
    refresh();
  }

  function clearLocal() {
    for (const timer of profile.progressTimers.values()) window.clearTimeout(timer);
    profile.progressTimers.clear();
    profile.unsynced = {};
    profile.pendingSaves.clear();
    profile.cloudSaved = [];
    profile.savedIds = [];
    profile.progressMap = {};
    refresh();
  }

  let lastRead: LastReadProgress | null = null;
  for (const entry of Object.values(profile.progressMap)) {
    if (!lastRead || entry.updatedAt > lastRead.updatedAt) lastRead = entry;
  }

  return {
    savedIds: profile.savedIds,
    progressMap: profile.progressMap,
    cloudReady: profile.cloudReady,
    lastRead,
    notice: profile.notice,
    dismissNotice: () => { profile.notice = null; refresh(); },
    toggleSave,
    updateProgress,
    removeProgress,
    clearLocal,
    importGuest: uid && (readSavedBookIds().some((id) => id > 0) ||
      Object.values(readProgressMap()).some((entry) => entry.bookId > 0)) ? async () => {
      await importGuestReading(uid, readSavedBookIds(), Object.values(readProgressMap()));
    } : undefined,
  };
}
