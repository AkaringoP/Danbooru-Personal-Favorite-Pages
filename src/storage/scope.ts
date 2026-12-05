// What the pages store and the folders store share inside one
// transaction (feature F): the account's records of each, the top of the
// custom order, the folder a page may go into, where a pin goes, and
// removing pages and putting them back. Both storage modules work through
// here, so neither imports the other.
import {
  ENTRY_LIMIT,
  FOLDER_LIMIT,
  FOLDER_GONE_ERROR,
  FOLDER_NAME_EMPTY_ERROR,
  FOLDERS_FULL_ERROR,
  FULL_ERROR,
  SORT_STEP,
} from '../config';
import {
  ActiveFolder,
  byId,
  cleanFolderName,
  FolderRecord,
  folderNameKey,
  folderResolver,
  isActiveFolder,
  removalsPastKeep,
} from '../model/folder';
import {
  isActive,
  isPinned,
  isWatched,
  type PageRecord,
  withWatch,
} from '../model/record';
import {fallbackTitle} from '../model/title';
import type {UserId} from '../model/user';
import {newId, requestToPromise} from './db';
import {putWatchState} from './page-state';

/** @return All page records of the account, tombstones included. */
export function getAllForUser(
  store: IDBObjectStore,
  userId: UserId,
): Promise<PageRecord[]> {
  return requestToPromise(
    store.index('by_user').getAll(IDBKeyRange.only(userId)),
  );
}

/** @return All folders of the account, removed ones included. */
export function getFoldersForUser(
  store: IDBObjectStore,
  userId: UserId,
): Promise<FolderRecord[]> {
  return requestToPromise(
    store.index('by_user').getAll(IDBKeyRange.only(userId)),
  );
}

/**
 * The sortOrder that puts an entry above everything else, in whichever
 * part of the list it goes (PLAN D8: new entries go to the top, Resolved
 * 7): below every page's and every folder's. A part's order is read
 * within the part, so a number below all of them is the top of any.
 * @param pages The pages store.
 * @param folders The folders store.
 * @param userId
 */
export async function topSortOrder(
  pages: IDBObjectStore,
  folders: IDBObjectStore,
  userId: UserId,
): Promise<number> {
  // The first record of each order index: one read each, however many
  // folders and removals the account keeps (final review FR12).
  const range = IDBKeyRange.bound([userId, -Infinity], [userId, Infinity]);
  const [page, folder] = await Promise.all(
    [pages, folders].map(store =>
      requestToPromise(store.index('by_user_order').openCursor(range)),
    ),
  );
  const orders = [page, folder]
    .filter(cursor => cursor !== null)
    .map(cursor => (cursor.value as {sortOrder: number}).sortOrder);
  return orders.length ? Math.min(...orders) - SORT_STEP : 0;
}

/**
 * Merges a chain is followed through a record at a time; a longer one (a
 * file can make one thousands long) is read whole instead (review of
 * FR1: 9,998 reads one after another took 170 ms an edit).
 */
const CHAIN_READS = 16;

/**
 * The live folder an id leads to (itself, or the one it was merged into),
 * read a record at a time rather than the account's folders whole (final
 * review FR12), up to CHAIN_READS.
 * @param folders The folders store.
 * @param userId
 * @param id A folder id; undefined for none.
 * @return The folder, or null when the id leads to none of the account's.
 */
export async function storedFolderAt(
  folders: IDBObjectStore,
  userId: UserId,
  id: string | undefined,
): Promise<ActiveFolder | null> {
  const seen = new Set<string>();
  let at = id;
  while (at !== undefined && !seen.has(at)) {
    if (seen.size === CHAIN_READS) {
      const all = byId(await getFoldersForUser(folders, userId));
      const live = folderResolver(all)(at);
      return live === null ? null : (all.get(live) as ActiveFolder);
    }
    seen.add(at);
    const folder: FolderRecord | undefined = await requestToPromise(
      folders.get(at),
    );
    if (!folder || folder.userId !== userId) return null;
    if (isActiveFolder(folder)) return folder;
    at = folder.mergedInto;
  }
  return null;
}

/**
 * Lets the oldest folder removals go past FOLDER_REMOVAL_KEEP
 * (removalsPastKeep), after a write that made one (review of FR2).
 * @param folders The folders store.
 * @param all The account's folders as the write left them.
 */
export async function keepRemovalsInBounds(
  folders: IDBObjectStore,
  all: Iterable<FolderRecord>,
): Promise<void> {
  await Promise.all(
    removalsPastKeep(all).map(folder =>
      requestToPromise(folders.delete(folder.id)),
    ),
  );
}

/**
 * @param folders The folders store.
 * @param userId
 * @param id A folder id a page is to go into; null for none.
 * @return The live folder it means (a folder merged away means the one
 *     it was merged into), or null for none; throws when the id names no
 *     live folder of the account.
 */
export async function targetFolder(
  folders: IDBObjectStore,
  userId: UserId,
  id: string | null,
): Promise<ActiveFolder | null> {
  if (id === null) return null;
  const folder = await storedFolderAt(folders, userId, id);
  if (!folder) throw new Error(FOLDER_GONE_ERROR);
  return folder;
}

/**
 * Makes an empty folder at the top of the pages in no folder, under the
 * pinned ones, where a new page goes (Resolved 7).
 * @param pages The pages store.
 * @param folders The folders store.
 * @param userId
 * @param all The account's folders, removed ones included.
 * @param name A name cleanFolderName left, free among the live folders.
 * @param now
 * @return The stored folder. Throws FOLDERS_FULL_ERROR at FOLDER_LIMIT.
 */
export async function makeFolder(
  pages: IDBObjectStore,
  folders: IDBObjectStore,
  userId: UserId,
  all: readonly FolderRecord[],
  name: string,
  now: number,
): Promise<ActiveFolder> {
  if (all.filter(isActiveFolder).length >= FOLDER_LIMIT) {
    throw new Error(FOLDERS_FULL_ERROR);
  }
  const folder: ActiveFolder = {
    id: newId(),
    userId,
    name,
    sortOrder: await topSortOrder(pages, folders, userId),
    pinned: false,
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
  };
  await requestToPromise(folders.add(folder));
  return folder;
}

/**
 * The folder a page is to go into when it is named rather than picked
 * (the save dialog's New folder…, F.4; F-16): the live folder of that
 * name, letter case aside (F-8), or a new one made as makeFolder makes
 * it, in the caller's transaction, so a save that fails makes none.
 * @param pages The pages store.
 * @param folders The folders store.
 * @param userId
 * @param name As typed; cleaned (cleanFolderName).
 * @param now
 * @return The folder. Throws FOLDER_NAME_EMPTY_ERROR when nothing is left
 *     of the name, or FOLDERS_FULL_ERROR.
 */
export async function folderNamed(
  pages: IDBObjectStore,
  folders: IDBObjectStore,
  userId: UserId,
  name: string,
  now: number,
): Promise<ActiveFolder> {
  const clean = cleanFolderName(name);
  if (!clean) throw new Error(FOLDER_NAME_EMPTY_ERROR);
  const all = await getFoldersForUser(folders, userId);
  const key = folderNameKey(clean);
  const held = all.find(
    (folder): folder is ActiveFolder =>
      isActiveFolder(folder) && folderNameKey(folder.name) === key,
  );
  return held ?? makeFolder(pages, folders, userId, all, clean, now);
}

/**
 * @param pages The account's pages, tombstones included.
 * @param folders The account's folders, removed ones included.
 * @param entry The page or folder being pinned or unpinned.
 * @param pinned
 * @return Its sortOrder next to where the pinned and the unpinned entries
 *     of its part meet (Resolved 52): a newly pinned one after the pinned
 *     ones, an unpinned one before the rest. A page's part is its folder;
 *     a folder's, the pages in no folder and the folders (feature F). As
 *     it was when the other half is empty.
 */
export function pinnedPlace(
  pages: readonly PageRecord[],
  folders: readonly FolderRecord[],
  entry: {id: string; folderId?: string; sortOrder: number},
  pinned: boolean,
): number {
  const byFolder = byId(folders);
  const resolve = folderResolver(byFolder);
  const part = byFolder.has(entry.id) ? null : resolve(entry.folderId);
  const others = [
    ...pages.filter(page => isActive(page) && resolve(page.folderId) === part),
    ...(part === null ? folders.filter(isActiveFolder) : []),
  ].filter(other => other.id !== entry.id && isPinned(other) === pinned);
  if (!others.length) return entry.sortOrder;
  // A loop, not Math.max(...orders): spread runs out of stack at about
  // 125,000 numbers (final review FR2).
  let edge = others[0].sortOrder;
  for (const other of others) {
    edge = pinned
      ? Math.max(edge, other.sortOrder)
      : Math.min(edge, other.sortOrder);
  }
  return pinned ? edge + SORT_STEP : edge - SORT_STEP;
}

/**
 * Turns active pages into tombstones, as every removal does: a removal
 * keeps neither title nor memo (final review R8: nothing reads them, and a
 * synced account carries its removals a year, in every file it writes),
 * and a removed page is no longer watched (feature C).
 * @param store The pages store.
 * @param state The page_state store.
 * @param userId
 * @param records The account's active pages to remove.
 * @param now The removal's time.
 */
export async function tombstonePages(
  store: IDBObjectStore,
  state: IDBObjectStore,
  userId: UserId,
  records: readonly PageRecord[],
  now: number,
): Promise<void> {
  // Asked all at once, not one after another: each wait is a turn of the
  // event loop, and 10,000 of them took seconds (final review R37). A
  // transaction answers its requests in the order made.
  await Promise.all([
    ...records.map(record =>
      requestToPromise(
        store.put(
          withWatch({
            ...record,
            title: fallbackTitle(record.url),
            memo: '',
            deletedAt: now,
            updatedAt: now,
          }),
        ),
      ),
    ),
    ...records
      .filter(isWatched)
      .map(record => putWatchState(state, userId, record.id, null)),
  ]);
}

/**
 * @param store The pages store.
 * @param userId
 * @param pages The records a removal took away, as they were.
 * @param at The removal's time.
 * @return Those that can come back: still the tombstones the removal left
 *     (same account and address, `deletedAt` and `updatedAt` its time),
 *     not saved again, synced over or purged since.
 */
export async function untouchedRemovals(
  store: IDBObjectStore,
  userId: UserId,
  pages: readonly PageRecord[],
  at: number,
): Promise<PageRecord[]> {
  const records: Array<PageRecord | undefined> = await Promise.all(
    pages.map(page => requestToPromise(store.get(page.id))),
  );
  return pages.filter((page, i) => {
    const record = records[i];
    return (
      page.userId === userId &&
      record !== undefined &&
      record.userId === userId &&
      record.url === page.url &&
      record.deletedAt === at &&
      record.updatedAt === at
    );
  });
}

/**
 * Throws FULL_ERROR when `adding` of the account's tombstones coming back
 * would take it over ENTRY_LIMIT. The records are counted first, so only
 * a list near the limit is read (final review R40).
 * @param store The pages store.
 * @param userId
 * @param adding Tombstones to put back.
 */
export async function requireRoomFor(
  store: IDBObjectStore,
  userId: UserId,
  adding: number,
): Promise<void> {
  const counted = await requestToPromise(
    store.index('by_user').count(IDBKeyRange.only(userId)),
  );
  if (
    counted > ENTRY_LIMIT &&
    (await getAllForUser(store, userId)).filter(isActive).length + adding >
      ENTRY_LIMIT
  ) {
    throw new Error(FULL_ERROR);
  }
}

/**
 * Puts back the tombstones a removal left that are still as it left
 * them, inside the caller's transaction (restorePages, restoreEntries).
 * @param store The pages store.
 * @param userId
 * @param removal The records as they were, and the removal's time.
 * @return How many came back.
 */
export async function revivePages(
  store: IDBObjectStore,
  userId: UserId,
  removal: {pages: readonly PageRecord[]; at: number},
): Promise<number> {
  const now = Math.max(Date.now(), removal.at + 1);
  const back = await untouchedRemovals(
    store,
    userId,
    removal.pages,
    removal.at,
  );
  if (!back.length) return 0;
  await requireRoomFor(store, userId, back.length);
  await Promise.all(
    back.map(page =>
      requestToPromise(
        store.put(withWatch({...page, deletedAt: null, updatedAt: now})),
      ),
    ),
  );
  return back.length;
}
