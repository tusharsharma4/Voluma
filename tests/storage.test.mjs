import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import ts from 'typescript';

function loadWithMocks(path, modules, browser = {}, globals = {}) {
  const source = readFileSync(new URL(path, import.meta.url), 'utf8');
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
    fileName: path,
  });
  const exports = {};
  new Function('exports', 'require', 'window', ...Object.keys(globals), outputText)(exports, (id) => {
    assert.ok(id in modules, `Unexpected import: ${id}`);
    return modules[id];
  }, browser, ...Object.values(globals));
  return exports;
}

test('reload waits for Currently Reading before revealing the saved viewport', () => {
  const events = new Map();
  let shelfTop = 2800;
  let navigationType = 'navigate';
  let onResize;
  let shelfMounted = true;
  const attributes = new Set();
  const browser = {
    location: { href: '/' },
    innerHeight: 900,
    scrollY: 2700,
    addEventListener: (type, callback) => events.set(type, callback),
    removeEventListener: (type) => events.delete(type),
    setTimeout: () => 1,
    clearTimeout: () => {},
  };
  const shelf = {
    dataset: { scrollAnchor: 'currently-reading' },
    isConnected: true,
    getBoundingClientRect: () => ({ top: shelfTop - browser.scrollY, bottom: shelfTop + 800 - browser.scrollY }),
  };
  const history = {
    state: {},
    scrollRestoration: 'auto',
    replaceState(state) { this.state = state; },
  };
  const refs = [];
  const effects = [];
  let refIndex = 0;
  let effectIndex = 0;
  const { useReloadScroll } = loadWithMocks('../src/hooks/useReloadScroll.ts', {
    react: {
      useRef: (value) => {
        const index = refIndex++;
        return refs[index] ?? (refs[index] = { current: value });
      },
      useLayoutEffect: (effect, deps) => {
        const index = effectIndex++;
        const previous = effects[index];
        if (previous && deps.every((value, i) => Object.is(value, previous.deps[i]))) return;
        previous?.cleanup?.();
        effects[index] = { deps, cleanup: effect() };
      },
    },
  }, browser, {
    document: {
      body: {},
      documentElement: {
        setAttribute: (name) => attributes.add(name),
        removeAttribute: (name) => attributes.delete(name),
      },
      scrollingElement: { scrollHeight: 5000, clientHeight: 900 },
      querySelectorAll: () => shelfMounted ? [shelf] : [],
    },
    history,
    performance: { getEntriesByType: () => [{ type: navigationType }] },
    ResizeObserver: class {
      constructor(callback) { onResize = callback; }
      observe() {}
      disconnect() {}
    },
  });
  const scroll = (top) => { browser.scrollY = top; };
  function render(layoutReady = true) {
    refIndex = 0;
    effectIndex = 0;
    useReloadScroll(undefined, scroll, true, layoutReady);
  }
  function unmount() {
    for (const effect of effects) effect.cleanup?.();
    effects.length = 0;
    refs.length = 0;
  }

  render();
  events.get('pagehide')();
  unmount();
  assert.deepEqual(history.state.volumaScrollAnchor, { name: 'currently-reading', top: 100 });

  navigationType = 'reload';
  browser.scrollY = 0;
  shelfMounted = false;
  render(false);
  onResize();
  assert.equal(browser.scrollY, 0);
  assert.equal(attributes.has('data-restoring-scroll'), true);
  shelfMounted = true;
  shelfTop = 2200;
  render();
  assert.equal(browser.scrollY, 2100);
  assert.equal(attributes.has('data-restoring-scroll'), false);
  shelfTop += 250;
  onResize();
  assert.equal(browser.scrollY, 2350);
  events.get('wheel')();
  assert.equal(history.scrollRestoration, 'auto');
  unmount();
});

test('reload prefers the innermost scroll anchor and saves its skeleton variant', () => {
  const events = new Map();
  const stored = new Map();
  const browser = {
    location: { href: '/', pathname: '/', search: '' },
    innerHeight: 900,
    scrollY: 1800,
    addEventListener: (type, callback) => events.set(type, callback),
    removeEventListener: (type) => events.delete(type),
    setTimeout: () => 1,
    clearTimeout: () => {},
  };
  const wrapper = {
    dataset: { scrollAnchor: 'library-shelves' },
    isConnected: true,
    getBoundingClientRect: () => ({ top: -400, bottom: 2000 }),
  };
  const shelf = {
    dataset: { scrollAnchor: 'currently-reading' },
    isConnected: true,
    getBoundingClientRect: () => ({ top: 80, bottom: 420 }),
  };
  const history = {
    state: {},
    scrollRestoration: 'auto',
    replaceState(state) { this.state = state; },
  };
  const { useReloadScroll } = loadWithMocks('../src/hooks/useReloadScroll.ts', {
    react: {
      useRef: (value) => ({ current: value }),
      useLayoutEffect: (effect) => { effect(); },
    },
  }, browser, {
    document: {
      body: {},
      documentElement: { setAttribute() {}, removeAttribute() {} },
      scrollingElement: { scrollHeight: 5000, clientHeight: 900 },
      querySelectorAll: () => [wrapper, shelf],
    },
    history,
    sessionStorage: {
      setItem: (k, v) => stored.set(k, v),
      getItem: (k) => stored.get(k) ?? null,
    },
    performance: { getEntriesByType: () => [{ type: 'navigate' }] },
    ResizeObserver: class { observe() {} disconnect() {} },
  });

  useReloadScroll(undefined, () => {}, true, true);
  events.get('pagehide')();
  assert.deepEqual(history.state.volumaScrollAnchor, { name: 'currently-reading', top: 80 });
  assert.deepEqual(JSON.parse(stored.get('voluma:skeleton-variant')), { path: '/', variant: 'shelves' });
});

test('legacy browser data is visible to the guest only', () => {
  const data = new Map();
  const storage = loadWithMocks('../src/utils/readingStorage.ts', {
    './consent': { isFunctionalStorageAllowed: () => true },
  }, { localStorage: { getItem: (key) => data.get(key), setItem: (key, value) => data.set(key, value) } });
  data.set('voluma:saved-books', '[12]');
  data.set('voluma:last-read', JSON.stringify({ bookId: 12, currentSpread: 3, totalSpreads: 10 }));
  storage.writeSavedBookIds([34], 'account-a');
  storage.writeProgressMap({ 34: { bookId: 34, currentSpread: 4, totalSpreads: 10 } }, 'account-a');
  storage.writePendingProgress(storage.readProgressMap('account-a'), 'account-a');
  assert.deepEqual(storage.readSavedBookIds('account-a'), [34]);
  assert.deepEqual(Object.keys(storage.readProgressMap('account-a')), ['34']);
  assert.deepEqual(storage.readSavedBookIds('account-b'), []);
  assert.deepEqual(storage.readProgressMap('account-b'), {});
  assert.deepEqual(storage.readPendingProgress('account-b'), {});
  assert.deepEqual(Object.keys(storage.readPendingProgress('account-a')), ['34']);
  assert.deepEqual(storage.readSavedBookIds(), [12]);
  assert.deepEqual(Object.keys(storage.readProgressMap()), ['12']);
});

test('atomic save changes preserve unrelated saves and a stale device does not replay its list', async () => {
  const saved = new Set([10]);
  const sent = [];
  const sync = loadWithMocks('../src/services/userSync.ts', {
    '../lib/firebase': { db: {} },
    'firebase/firestore': {
      doc: (_db, path, uid) => `${path}/${uid}`,
      arrayUnion: (...ids) => ({ operation: 'add', ids }),
      arrayRemove: (...ids) => ({ operation: 'remove', ids }),
      async setDoc(path, fields, options) {
        assert.equal(path, 'users/reader');
        assert.deepEqual(options, { merge: true });
        const { operation, ids } = fields.savedBookIds;
        assert.equal(ids.length, 1);
        sent.push(ids[0]);
        await Promise.resolve();
        for (const id of ids) operation === 'add' ? saved.add(id) : saved.delete(id);
      },
    },
  });
  await Promise.all([sync.saveCloudBookChange('reader', 11, true), sync.saveCloudBookChange('reader', 12, true)]);
  await sync.saveCloudBookChange('reader', 10, false);
  await sync.saveCloudBookChange('reader', 13, true);
  assert.deepEqual([...saved], [11, 12, 13]);
  assert.deepEqual(sent, [11, 12, 10, 13]);
});

test('late cloud results from a previous account leave the active profile alone', () => {
  const callbacks = new Map();
  const savedLocally = new Map();
  let leaveAccount;
  const hooks = loadWithMocks('../src/hooks/useReadingProfile.ts', {
    react: {
      useCallback: (fn) => fn,
      useEffect: (effect) => effect(),
      useLayoutEffect: (effect) => { leaveAccount = effect(); },
      useMemo: (factory) => factory(),
      useReducer: () => [0, () => {}],
    },
    '../services/userSync': {
      watchCloudProfile: (uid, callback) => { callbacks.set(uid, callback); return () => {}; },
    },
    '../utils/readingStorage': {
      readPendingProgress: () => ({}),
      readProgressMap: () => ({}),
      readSavedBookIds: (uid) => uid === 'guest' ? [10] : [],
      writeProgressMap: () => {},
      writeSavedBookIds: (ids, uid) => savedLocally.set(uid, ids),
    },
  }, { clearTimeout });

  hooks.useReadingProfile('reader-a', false);
  leaveAccount();
  assert.equal(hooks.useReadingProfile('reader-b', false).cloudReady, false);
  callbacks.get('reader-b')({ savedBookIds: [20], readingProgress: {} });
  callbacks.get('reader-a')({ savedBookIds: [10], readingProgress: {} });
  assert.deepEqual([...savedLocally], [['reader-b', [20]]]);
  leaveAccount();
});

test('Google verification precedes profile deletion and partial success is reported', async () => {
  const actions = [];
  let failAt = 'verify';
  const { AuthProvider } = loadWithMocks('../src/context/AuthContext.tsx', {
    react: { createContext: () => ({}), useEffect: () => {}, useState: (value) => [value, () => {}], useCallback: (fn) => fn },
    'react/jsx-runtime': { jsx: (_type, props) => props },
    '../lib/firebase': { auth: { currentUser: { uid: 'reader' } }, googleProvider: {} },
    '../services/userSync': { deleteCloudProfile: async () => actions.push('profile') },
    'firebase/auth': {
      reauthenticateWithPopup: async () => { actions.push('verify'); if (failAt === 'verify') throw new Error('cancelled'); },
      deleteUser: async () => { actions.push('account'); if (failAt === 'account') throw new Error('unavailable'); },
    },
  });
  const { deleteAccountAndCloudData } = AuthProvider({ children: null }).value;
  assert.equal((await deleteAccountAndCloudData()).ok, false);
  assert.deepEqual(actions, ['verify']);
  actions.length = 0;
  failAt = 'account';
  const result = await deleteAccountAndCloudData();
  assert.equal(result.ok, false);
  assert.match(result.message, /profile was deleted.*account remains/i);
  assert.deepEqual(actions, ['verify', 'profile', 'account']);
});

test('thumbnail updates use the current record and never recreate a deleted or replaced upload', async () => {
  const original = { id: -12, kind: 'pdf', createdAt: 1, fileName: 'private.pdf', fileSize: 3, book: { title: 'Original' } };
  let stored;
  let request;
  let writes;
  let pending;
  const transaction = {
    objectStore: (store) => ({
      get: () => { request = { result: stored }; return request; },
      put: (record) => writes.push({ store, record }),
      add: (record) => writes.push({ store, record }),
      delete: (id) => { writes.push({ store, id }); stored = undefined; },
      clear: () => { writes.push({ store }); stored = undefined; },
    }),
  };
  const browser = { indexedDB: { open: () => {
    const open = { result: { transaction: () => transaction, close: () => {} } };
    queueMicrotask(() => open.onsuccess());
    return open;
  } } };
  const storage = loadWithMocks('../src/utils/uploadedBooksStorage.ts', {}, browser);
  async function update(record) {
    stored = record;
    writes = [];
    pending = storage.updateUploadedBookThumbnail(original, 'cover');
    await Promise.resolve();
    await Promise.resolve();
    request.onsuccess();
    transaction.oncomplete();
    return pending;
  }
  assert.equal(await update(undefined), false);
  assert.deepEqual(writes, []);
  assert.equal(await update({ ...original, createdAt: 2 }), false);
  assert.deepEqual(writes, []);
  assert.equal(await update({ ...original, book: { title: 'Edited' }, pdfData: 'original bytes' }), true);
  assert.deepEqual(writes.map(({ store }) => store), ['uploadedBooks', 'uploadedBookSummaries']);
  assert.deepEqual(writes[0].record.book, { title: 'Edited', coverUrl: 'cover' });
  assert.equal(writes[0].record.pdfData, 'original bytes');
  assert.equal(writes[1].record.pdfData, undefined);

  for (const remove of [() => storage.deleteUploadedBook(original.id), () => storage.clearAllUploadedBooks()]) {
    stored = original;
    const removal = remove();
    await Promise.resolve();
    await Promise.resolve();
    transaction.oncomplete();
    await removal;
    assert.equal(await update(stored), false);
    assert.deepEqual(writes, []);
  }

  let completed = false;
  const save = storage.saveUploadedBook(original).then(() => { completed = true; });
  const saveRejected = assert.rejects(save, /Could not save this book/);
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(completed, false);
  transaction.onabort();
  await saveRejected;

  const deletion = storage.deleteUploadedBook(original.id);
  const deletionRejected = assert.rejects(deletion, /Storage transaction aborted/);
  await Promise.resolve();
  await Promise.resolve();
  transaction.onabort();
  await deletionRejected;
});
