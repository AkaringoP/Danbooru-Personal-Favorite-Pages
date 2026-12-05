// The IndexedDB connection and its transaction helper (phase 2, T2.4 #4).
// Every public storage function takes the account id explicitly and reads
// through a per-user index, so no code path can see another account's
// records (PLAN D2-3). Deletions are tombstones (deletedAt) so they can
// travel through Sync exports (PLAN D1-6, Resolved 9).
import {
  DB_NAME,
  DB_VERSION,
  LOG_PREFIX,
  STORE_FOLDERS,
  STORE_PAGE_STATE,
  STORE_PAGES,
  STORE_SETTINGS,
} from '../config';

let dbPromise: Promise<IDBDatabase> | null = null;

/**
 * Called after every committed transaction that wrote to the pages store
 * or the folders store, whoever wrote: sync (feature E, E.4) follows the
 * list's changes from here rather than from each place that changes it.
 * One that only read them (a page's state recorded, a save that changed
 * nothing) tells no one (final review R40: each such one cost a sync's
 * look at the list).
 */
export const pageWriteListeners = new Set<() => void>();

/** Opens the database once per page and reuses the connection. */
export function openDB(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    // Each step adds only what is missing, so an older database keeps its
    // records and a new one gets everything at once.
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_PAGES)) {
        const pages = db.createObjectStore(STORE_PAGES, {keyPath: 'id'});
        pages.createIndex('by_user', 'userId');
        pages.createIndex('by_user_url', ['userId', 'url'], {unique: true});
        pages.createIndex('by_user_created', ['userId', 'createdAt']);
        pages.createIndex('by_user_order', ['userId', 'sortOrder']);
      }
      if (!db.objectStoreNames.contains(STORE_SETTINGS)) {
        db.createObjectStore(STORE_SETTINGS, {keyPath: 'key'});
      }
      // Version 2 (feature B).
      if (!db.objectStoreNames.contains(STORE_PAGE_STATE)) {
        const state = db.createObjectStore(STORE_PAGE_STATE, {keyPath: 'id'});
        state.createIndex('by_user', 'userId');
      }
      // Version 3 (feature F). Names are kept one per live folder of an
      // account by the code, not an index: they compare letter case aside
      // (folderNameKey), and a sync merges two folders of one name in the
      // same transaction that brings them together (F.1).
      if (!db.objectStoreNames.contains(STORE_FOLDERS)) {
        const folders = db.createObjectStore(STORE_FOLDERS, {keyPath: 'id'});
        folders.createIndex('by_user', 'userId');
      }
      // Version 4 (feature F, final review FR12): the folders' order, so
      // the top of the list is one record away (topSortOrder) rather than
      // every folder, removals included. Version 3 was never released,
      // but development builds made it: those databases get the index
      // here.
      const folders = request.transaction!.objectStore(STORE_FOLDERS);
      if (!folders.indexNames.contains('by_user_order')) {
        folders.createIndex('by_user_order', ['userId', 'sortOrder']);
      }
    };
    request.onsuccess = () => {
      const db = request.result;
      // A newer version of the script is upgrading the schema in another
      // tab: let go so that tab is not blocked.
      db.onversionchange = () => {
        db.close();
        dbPromise = null;
      };
      db.onclose = () => {
        dbPromise = null;
      };
      resolve(db);
    };
    request.onerror = () => {
      dbPromise = null;
      reject(request.error);
    };
    request.onblocked = () => {
      console.warn(LOG_PREFIX, 'database upgrade blocked by another tab');
    };
  });
  return dbPromise;
}

/** @return Settles with the request's result or error. */
export function requestToPromise<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

/**
 * Runs `work` in a single transaction over one store; see withStores.
 * @param storeName
 * @param mode 'readonly' or 'readwrite'.
 * @param work
 */
export function withStore<T>(
  storeName: string,
  mode: IDBTransactionMode,
  work: (store: IDBObjectStore) => T | Promise<T>,
): Promise<T> {
  return withStores([storeName], mode, work);
}

/**
 * Runs `work` in a single transaction over `storeNames`, handing it the
 * stores in that order, and resolves with its return value once the
 * transaction has committed. If `work` throws, the transaction is aborted
 * so partial writes roll back. `work` may await IndexedDB requests but
 * nothing else, or the transaction auto-commits early.
 * @param storeNames
 * @param mode 'readonly' or 'readwrite'.
 * @param work
 */
export async function withStores<T>(
  storeNames: readonly string[],
  mode: IDBTransactionMode,
  work: (...stores: IDBObjectStore[]) => T | Promise<T>,
): Promise<T> {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction([...storeNames], mode);
    const stores = storeNames.map(name => tx.objectStore(name));
    let result: T;
    let failed = false;
    let pagesWritten = false;
    const listStores =
      mode === 'readwrite'
        ? storeNames.filter(
            name => name === STORE_PAGES || name === STORE_FOLDERS,
          )
        : [];
    for (const storeName of listStores) {
      // The list's writes are noted on the store object itself, the one
      // `work` gets (a transaction hands out one object a store).
      const listed = stores[storeNames.indexOf(storeName)];
      try {
        for (const name of ['put', 'add', 'delete', 'clear'] as const) {
          const write = listed[name].bind(listed) as (
            ...args: unknown[]
          ) => unknown;
          const noted = (...args: unknown[]) => {
            pagesWritten = true;
            return write(...args);
          };
          Object.defineProperty(listed, name, {value: noted});
          // A sandbox may drop the property without a word (pre-release
          // check P14: never seen, not ruled out on Firefox).
          if (listed[name] !== noted) throw new Error('write not noted');
        }
      } catch {
        // A store object that takes no properties (a manager's sandbox):
        // every such transaction counts as a write, as before R40.
        pagesWritten = true;
      }
    }
    tx.oncomplete = () => {
      if (failed) return;
      resolve(result);
      if (pagesWritten) {
        for (const listener of pageWriteListeners) {
          try {
            listener();
          } catch (err) {
            console.error(LOG_PREFIX, err);
          }
        }
      }
    };
    tx.onabort = () => {
      if (!failed) reject(tx.error || new Error('transaction aborted'));
    };
    Promise.resolve()
      .then(() => work(...stores))
      .then(
        value => {
          result = value;
        },
        err => {
          failed = true;
          try {
            tx.abort();
          } catch {
            // Already finished; nothing left to roll back.
          }
          reject(err);
        },
      );
  });
}

/** @return A random record id, stable across devices. */
export function newId(): string {
  if (crypto.randomUUID) return crypto.randomUUID();
  return Date.now().toString(36) + Math.random().toString(36).slice(2);
}
