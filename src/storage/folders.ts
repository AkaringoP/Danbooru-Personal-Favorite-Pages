// The folders store (feature F): one level of folders per account, each
// placed among the pages in no folder. Every function takes the account id
// and reads through the per-user index, as the pages store does; what the
// two stores share is in ./scope.
import {
  FOLDER_EXISTS_ERROR,
  FOLDER_LIMIT,
  FOLDER_GONE_ERROR,
  FOLDER_NAME_EMPTY_ERROR,
  SORT_STEP,
  STORE_FOLDERS,
  STORE_PAGE_STATE,
  STORE_PAGES,
} from '../config';
import {
  ActiveFolder,
  byId,
  cleanFolderName,
  FolderRecord,
  folderNameKey,
  folderResolver,
  isActiveFolder,
  resolveFolder,
} from '../model/folder';
import {
  isActive,
  isPinned,
  type PageRecord,
  withFolder,
  withWatch,
} from '../model/record';
import type {UserId} from '../model/user';
import {requestToPromise, withStore, withStores} from './db';
import {
  getAllForUser,
  getFoldersForUser,
  keepRemovalsInBounds,
  makeFolder,
  pinnedPlace,
  requireRoomFor,
  revivePages,
  tombstonePages,
  topSortOrder,
  untouchedRemovals,
} from './scope';

/** @return The account's folders, removed ones left out. */
export function listFolders(userId: UserId): Promise<ActiveFolder[]> {
  return withStore(STORE_FOLDERS, 'readonly', async store =>
    (await getFoldersForUser(store, userId)).filter(isActiveFolder),
  );
}

/** @return All the account's folders, removed ones included. */
export function listAllFolders(userId: UserId): Promise<FolderRecord[]> {
  return withStore(STORE_FOLDERS, 'readonly', store =>
    getFoldersForUser(store, userId),
  );
}

/**
 * @param folders The account's folders.
 * @param value A name as typed.
 * @param except The folder being renamed, whose own name does not count.
 * @return The name cleaned; throws FOLDER_NAME_EMPTY_ERROR when nothing is
 *     left of it and FOLDER_EXISTS_ERROR when another live folder has it,
 *     letter case aside (F-8).
 */
function freeName(
  folders: readonly FolderRecord[],
  value: string,
  except?: string,
): string {
  const name = cleanFolderName(value);
  if (!name) throw new Error(FOLDER_NAME_EMPTY_ERROR);
  const key = folderNameKey(name);
  if (
    folders.some(
      folder =>
        isActiveFolder(folder) &&
        folder.id !== except &&
        folderNameKey(folder.name) === key,
    )
  ) {
    throw new Error(FOLDER_EXISTS_ERROR);
  }
  return name;
}

/**
 * @param folders The account's folders.
 * @param id
 * @return The live folder; throws when the id names none of the account.
 */
function liveFolder(
  folders: readonly FolderRecord[],
  id: string,
): ActiveFolder {
  const folder = folders.find(candidate => candidate.id === id);
  if (!folder || !isActiveFolder(folder)) throw new Error(FOLDER_GONE_ERROR);
  return folder;
}

/**
 * Makes an empty folder at the top of the pages in no folder, under the
 * pinned ones, where a new page goes (Resolved 7).
 * @param userId
 * @param name As typed; cleaned (cleanFolderName).
 * @return The stored folder. Throws FOLDER_NAME_EMPTY_ERROR,
 *     FOLDER_EXISTS_ERROR, or FOLDERS_FULL_ERROR at FOLDER_LIMIT.
 */
export function createFolder(
  userId: UserId,
  name: string,
): Promise<ActiveFolder> {
  return withStores(
    [STORE_PAGES, STORE_FOLDERS],
    'readwrite',
    async (pages, store) => {
      const all = await getFoldersForUser(store, userId);
      const clean = freeName(all, name);
      return makeFolder(pages, store, userId, all, clean, Date.now());
    },
  );
}

/**
 * Renames a folder. A name that cleans to the one it has writes nothing,
 * so its `updatedAt` stays; another letter case of it is a new name.
 * @param userId
 * @param id
 * @param name As typed.
 * @return The stored folder. Throws as createFolder does for the name.
 */
export function renameFolder(
  userId: UserId,
  id: string,
  name: string,
): Promise<ActiveFolder> {
  return withStore(STORE_FOLDERS, 'readwrite', async store => {
    const all = await getFoldersForUser(store, userId);
    const folder = liveFolder(all, id);
    const clean = freeName(all, name, id);
    if (clean === folder.name) return folder;
    const next = {...folder, name: clean, updatedAt: Date.now()};
    await requestToPromise(store.put(next));
    return next;
  });
}

/**
 * Pins a folder among the pinned pages in no folder, or unpins it, as
 * setPagePinned does a page (Resolved 52).
 * @return The stored folder.
 */
export function setFolderPinned(
  userId: UserId,
  id: string,
  pinned: boolean,
): Promise<ActiveFolder> {
  return withStores(
    [STORE_PAGES, STORE_FOLDERS],
    'readwrite',
    async (pageStore, store) => {
      const folders = await getFoldersForUser(store, userId);
      const folder = liveFolder(folders, id);
      if (isPinned(folder) === pinned) return folder;
      const pages = await getAllForUser(pageStore, userId);
      const next = {
        ...folder,
        pinned,
        sortOrder: pinnedPlace(pages, folders, folder, pinned),
        updatedAt: Date.now(),
      };
      await requestToPromise(store.put(next));
      return next;
    },
  );
}

/** What a move of pages changed, so Undo can put them back. */
export interface PageMove {
  /** The records moved, as they were before. */
  pages: PageRecord[];
  /** The move's time: the moved records' `updatedAt` and `folderAt`. */
  at: number;
  /** Where they went: a live folder, or null for none. */
  folder: ActiveFolder | null;
  /** The folder is one this move made (F-16: Undo takes it away too). */
  made: boolean;
  /**
   * How many of the pages asked for are the account's and not removed:
   * fewer when some were removed meanwhile (another tab, a sync).
   */
  found: number;
}

/** Where pages go: a live folder's id, null for none, or a folder by name. */
export type MoveTarget = string | null | {name: string};

/**
 * Moves pages into a folder, or out of any, in one transaction (F-11):
 * to the top of its unpinned pages, in the order given, as savePage puts
 * one page there. A page there already (in it, in a folder merged into
 * it, or for none in a folder since removed) is left as it is, and so are
 * other accounts' pages and removed ones.
 * @param userId
 * @param ids In the order they are to stand.
 * @param target The live folder they go into, null for none, or a name:
 *     the live folder of that name, letter case aside (F-8), or a new one
 *     made in the same transaction (the picker's New folder…, F-16), and
 *     only when a page goes into it.
 * @return The records moved, as they were, and when. Throws
 *     FOLDER_GONE_ERROR for a folder no longer there, and for a name as
 *     folderNamed does.
 */
export function movePages(
  userId: UserId,
  ids: readonly string[],
  target: MoveTarget,
): Promise<PageMove> {
  return withStores(
    [STORE_PAGES, STORE_FOLDERS],
    'readwrite',
    async (store, folders) => {
      const now = Date.now();
      const listed = await getFoldersForUser(folders, userId);
      const all = byId(listed);
      const resolve = folderResolver(all);
      const name =
        typeof target === 'object' && target !== null ? target.name : null;
      const named = name !== null;
      let folder: ActiveFolder | null = null;
      if (named) {
        const clean = cleanFolderName(name);
        if (!clean) throw new Error(FOLDER_NAME_EMPTY_ERROR);
        const key = folderNameKey(clean);
        folder =
          listed.find(
            (each): each is ActiveFolder =>
              isActiveFolder(each) && folderNameKey(each.name) === key,
          ) ?? null;
      } else if (target !== null) {
        // The list read above serves: no second read (final review FR12).
        const live = resolve(target as string);
        folder = live === null ? null : (all.get(live) as ActiveFolder);
        if (!folder) throw new Error(FOLDER_GONE_ERROR);
      }
      // A name no folder has yet: every page goes, into one made below.
      const to = folder?.id ?? (named ? undefined : null);
      const records: Array<PageRecord | undefined> = await Promise.all(
        [...new Set(ids)].map(id => requestToPromise(store.get(id))),
      );
      const live = records.filter(
        (record): record is PageRecord =>
          record !== undefined && record.userId === userId && isActive(record),
      );
      const found = live.length;
      const moving = live.filter(record => resolve(record.folderId) !== to);
      const made = named && !folder;
      if (!moving.length) {
        return {pages: [], at: now, folder, made: false, found};
      }
      if (made) {
        // No live folder has the name (looked for above), in this
        // transaction: made here, from the list already read.
        folder = await makeFolder(
          store,
          folders,
          userId,
          listed,
          cleanFolderName(name),
          now,
        );
      }
      const top = await topSortOrder(store, folders, userId);
      await Promise.all(
        moving.map((record, i) =>
          requestToPromise(
            store.put(
              withFolder(
                {
                  ...record,
                  sortOrder: top - (moving.length - 1 - i) * SORT_STEP,
                  pinned: false,
                  updatedAt: now,
                },
                folder?.id ?? null,
                now,
              ),
            ),
          ),
        ),
      );
      return {pages: moving, at: now, folder, made, found};
    },
  );
}

/**
 * Undoes a move: each page goes back to the folder, place and pin it had,
 * with a new `updatedAt` and `folderAt`, so a sync carries it back too.
 * Only a page nothing touched since goes back. One whose folder was
 * removed since shows in no folder. A folder the move made goes too when
 * it is empty then and unchanged since (F-16), as removeFolder leaves one.
 * @param userId
 * @param move What movePages answered.
 * @return How many pages went back.
 */
export function undoMove(userId: UserId, move: PageMove): Promise<number> {
  return withStores(
    [STORE_PAGES, STORE_FOLDERS],
    'readwrite',
    async (store, folders) => {
      const back = await movePagesBack(store, userId, move);
      if (move.made && move.folder?.userId === userId) {
        await dropMadeFolder(store, folders, userId, move);
      }
      return back;
    },
  );
}

/**
 * @param store The pages store.
 * @param userId
 * @param move
 * @return How many pages went back.
 */
async function movePagesBack(
  store: IDBObjectStore,
  userId: UserId,
  move: PageMove,
): Promise<number> {
  const now = Math.max(Date.now(), move.at + 1);
  const records: Array<PageRecord | undefined> = await Promise.all(
    move.pages.map(page => requestToPromise(store.get(page.id))),
  );
  const back = move.pages.filter((page, i) => {
    const record = records[i];
    return (
      page.userId === userId &&
      record !== undefined &&
      record.userId === userId &&
      record.url === page.url &&
      isActive(record) &&
      record.updatedAt === move.at &&
      record.folderAt === move.at
    );
  });
  await Promise.all(
    back.map(page =>
      requestToPromise(
        store.put(
          withFolder({...page, updatedAt: now}, page.folderId ?? null, now),
        ),
      ),
    ),
  );
  return back.length;
}

/**
 * Takes away the folder a move made, once Undo has moved its pages back,
 * if it holds no live page, through a merge or not, and nothing changed it
 * since it was made (a rename, a pin, a move, a sync).
 * @param store The pages store.
 * @param folders The folders store.
 * @param userId The account the folder is of.
 * @param move
 */
async function dropMadeFolder(
  store: IDBObjectStore,
  folders: IDBObjectStore,
  userId: UserId,
  move: PageMove,
): Promise<void> {
  const made = move.folder!;
  const all = await getFoldersForUser(folders, userId);
  const folder = all.find(each => each.id === made.id);
  if (
    !folder ||
    !isActiveFolder(folder) ||
    folder.updatedAt !== made.updatedAt
  ) {
    return;
  }
  const resolve = folderResolver(byId(all));
  const pages = await getAllForUser(store, userId);
  if (
    pages.some(page => isActive(page) && resolve(page.folderId) === made.id)
  ) {
    return;
  }
  const now = Math.max(Date.now(), move.at + 1);
  const removal = {...folder, name: '', deletedAt: now, updatedAt: now};
  await requestToPromise(folders.put(removal));
  await keepRemovalsInBounds(
    folders,
    all.map(each => (each.id === removal.id ? removal : each)),
  );
}

/** What a folder's removal took away, so Undo can put it back. */
export interface FolderRemoval {
  /** The folder as it was. */
  folder: ActiveFolder;
  /** Its pages as they were. */
  pages: PageRecord[];
  /** The removal's time. */
  at: number;
}

/**
 * Removes a folder and the pages in it, in one transaction (F-9): the
 * pages as removePages removes them, the folder as a tombstone that keeps
 * no name (final review R8: what was removed is not kept). A page that
 * names a folder merged into this one is in it, and goes too.
 * @param userId
 * @param id
 * @return The folder and pages removed, as they were, and when.
 */
export function removeFolder(
  userId: UserId,
  id: string,
): Promise<FolderRemoval> {
  return withStores(
    [STORE_PAGES, STORE_PAGE_STATE, STORE_FOLDERS],
    'readwrite',
    async (store, state, folders) => {
      const now = Date.now();
      const all = await getFoldersForUser(folders, userId);
      const folder = liveFolder(all, id);
      const resolve = folderResolver(byId(all));
      const pages = (await getAllForUser(store, userId)).filter(
        page => isActive(page) && resolve(page.folderId) === id,
      );
      const removal = {...folder, name: '', deletedAt: now, updatedAt: now};
      await requestToPromise(folders.put(removal));
      await keepRemovalsInBounds(
        folders,
        all.map(each => (each.id === id ? removal : each)),
      );
      await tombstonePages(store, state, userId, pages, now);
      return {folder, pages, at: now};
    },
  );
}

/** What removeEntries took away, so Undo can put it back. */
export interface EntriesRemoval {
  /** Each folder with its pages, as removeFolder answers. */
  folders: FolderRemoval[];
  /** The other pages, as removePages answers. */
  pages: {pages: PageRecord[]; at: number};
}

/**
 * Removes folders with the pages in them and other pages, in one
 * transaction and at one time (user request, 2026-12-05: folders ticked
 * on the list page with pages or without). Each folder goes as
 * removeFolder removes it; a page that is in one of them goes with its
 * folder, the rest as removePages removes them. A folder or page gone
 * meanwhile is passed over.
 * @param userId
 * @param folderIds
 * @param pageIds
 * @return What went, as it was.
 */
export function removeEntries(
  userId: UserId,
  folderIds: readonly string[],
  pageIds: readonly string[],
): Promise<EntriesRemoval> {
  return withStores(
    [STORE_PAGES, STORE_PAGE_STATE, STORE_FOLDERS],
    'readwrite',
    async (store, state, folders) => {
      const now = Date.now();
      const all = await getFoldersForUser(folders, userId);
      const resolve = folderResolver(byId(all));
      const gone = new Set(folderIds);
      const live = all.filter(
        (folder): folder is ActiveFolder =>
          gone.has(folder.id) && isActiveFolder(folder),
      );
      const active = (await getAllForUser(store, userId)).filter(isActive);
      const held = new Map<string, PageRecord[]>(
        live.map(folder => [folder.id, []]),
      );
      const loose: PageRecord[] = [];
      const picked = new Set(pageIds);
      for (const page of active) {
        const inside = held.get(resolve(page.folderId) ?? '');
        if (inside) {
          inside.push(page);
        } else if (picked.has(page.id)) {
          loose.push(page);
        }
      }
      const removals = new Map(
        live.map(folder => [
          folder.id,
          {...folder, name: '', deletedAt: now, updatedAt: now},
        ]),
      );
      await Promise.all(
        [...removals.values()].map(removal =>
          requestToPromise(folders.put(removal)),
        ),
      );
      await keepRemovalsInBounds(
        folders,
        all.map(each => removals.get(each.id) ?? each),
      );
      const pages = [...held.values()].flat();
      await tombstonePages(store, state, userId, [...pages, ...loose], now);
      return {
        folders: live.map(folder => ({
          folder,
          pages: held.get(folder.id)!,
          at: now,
        })),
        pages: {pages: loose, at: now},
      };
    },
  );
}

/**
 * Removes the folders "Follow the synced list" lets go (feature E's stale
 * choice, F.3): those of `ids` still live, unchanged since `before` and
 * empty, with no live page in them, through a merge or not. Each goes as
 * removeFolder leaves a folder.
 * @param userId
 * @param ids
 * @param before This device's last sync.
 * @return How many it removed.
 */
export function dropFolders(
  userId: UserId,
  ids: ReadonlySet<string>,
  before: number,
): Promise<number> {
  if (!ids.size) return Promise.resolve(0);
  return withStores(
    [STORE_PAGES, STORE_FOLDERS],
    'readwrite',
    async (store, folders) => {
      const now = Date.now();
      const all = await getFoldersForUser(folders, userId);
      const resolve = folderResolver(byId(all));
      const held = new Set(
        (await getAllForUser(store, userId))
          .filter(isActive)
          .map(page => resolve(page.folderId)),
      );
      const gone = all.filter(
        folder =>
          ids.has(folder.id) &&
          isActiveFolder(folder) &&
          folder.updatedAt <= before &&
          !held.has(folder.id),
      );
      const removals = new Map(
        gone.map(folder => [
          folder.id,
          {...folder, name: '', deletedAt: now, updatedAt: now},
        ]),
      );
      await Promise.all(
        [...removals.values()].map(removal =>
          requestToPromise(folders.put(removal)),
        ),
      );
      await keepRemovalsInBounds(
        folders,
        all.map(each => removals.get(each.id) ?? each),
      );
      return gone.length;
    },
  );
}

/**
 * Undoes a folder's removal: the folder comes back as it was, with a new
 * `updatedAt`, and its pages as restorePages puts them back. When another
 * live folder has its name by then, the pages go to the top of that one,
 * in their order and unpinned, and this one stays removed (F-8: one live
 * folder per name). When the folder was synced over or purged since, only
 * the pages come back, to
 * wherever their folder id reads as now (another name given elsewhere, a
 * folder it was merged into, or none). With FOLDER_LIMIT live folders
 * by then, the folder stays removed and its pages come back at the top of
 * no folder (`full`).
 * @param userId
 * @param removal What removeFolder answered.
 * @return The live folder the pages are in now (null for none), how
 *     many came back, and `full` when the folder found no room.
 */
export function restoreFolder(
  userId: UserId,
  removal: FolderRemoval,
): Promise<FolderRestore> {
  return withStores(
    [STORE_PAGES, STORE_FOLDERS],
    'readwrite',
    (store, folders) => reviveFolder(store, folders, userId, removal),
  );
}

/** What restoreFolder answers. */
export interface FolderRestore {
  /** The live folder the pages are in now; null for none. */
  folder: ActiveFolder | null;
  /** How many pages came back. */
  pages: number;
  /** The folder found no room (FOLDER_LIMIT) and stayed removed. */
  full?: true;
}

/**
 * restoreFolder's work, inside the caller's transaction.
 * @param store The pages store.
 * @param folders The folders store.
 * @param userId
 * @param removal
 * @return As restoreFolder.
 */
async function reviveFolder(
  store: IDBObjectStore,
  folders: IDBObjectStore,
  userId: UserId,
  removal: FolderRemoval,
): Promise<FolderRestore> {
  if (removal.folder.userId !== userId) return {folder: null, pages: 0};
  const now = Math.max(Date.now(), removal.at + 1);
  const all = await getFoldersForUser(folders, userId);
  const id = removal.folder.id;
  const stored = all.find(folder => folder.id === id);
  const key = folderNameKey(removal.folder.name);
  const holder = all.find(
    folder =>
      isActiveFolder(folder) &&
      folder.id !== id &&
      folderNameKey(folder.name) === key,
  );
  const back = await untouchedRemovals(
    store,
    userId,
    removal.pages,
    removal.at,
  );
  await requireRoomFor(store, userId, back.length);
  // Where the pages go: the folder they read as in, when a sync brought
  // it back or merged it into another; else the live folder holding its
  // name (F-8), at the top of it, unpinned, as a move puts them; else the
  // folder itself, back as it was; else (synced over) none.
  const live = resolveFolder(byId(all), id);
  let home: ActiveFolder | null = null;
  let placed = false;
  let full = false;
  if (live !== null) {
    home = liveFolder(all, live);
  } else if (holder && isActiveFolder(holder)) {
    home = holder;
    placed = true;
  } else if (
    stored?.deletedAt === removal.at &&
    stored.updatedAt === removal.at
  ) {
    if (all.filter(isActiveFolder).length >= FOLDER_LIMIT) {
      // No room for the folder: its pages still come back, at the top
      // of no folder, rather than stay removed (final review FR15).
      full = true;
      placed = true;
    } else {
      home = {...removal.folder, updatedAt: now};
      await requestToPromise(folders.put(home));
    }
  }
  // In the order they stood: pinned first, then by place.
  const ordered = placed
    ? [...back].sort(
        (a, b) =>
          Number(isPinned(b)) - Number(isPinned(a)) ||
          a.sortOrder - b.sortOrder,
      )
    : back;
  const top = placed ? await topSortOrder(store, folders, userId) : 0;
  await Promise.all(
    ordered.map((page, i) => {
      const revived = {...page, deletedAt: null, updatedAt: now};
      return requestToPromise(
        store.put(
          withWatch(
            placed
              ? withFolder(
                  {
                    ...revived,
                    sortOrder: top - (ordered.length - 1 - i) * SORT_STEP,
                    pinned: false,
                  },
                  home ? home.id : null,
                  now,
                )
              : revived,
          ),
        ),
      );
    }),
  );
  return {folder: home, pages: back.length, ...(full ? {full} : {})};
}

/**
 * Undoes removeEntries in one transaction: each folder as restoreFolder
 * puts it back, then the other pages as restorePages does. A failure (the
 * list full, say) puts nothing back, so Undo is all or nothing, as the
 * removal was.
 * @param userId
 * @param removal What removeEntries answered.
 * @return Each folder's answer, in the removal's order, and how many of
 *     the other pages came back.
 */
export function restoreEntries(
  userId: UserId,
  removal: EntriesRemoval,
): Promise<{folders: FolderRestore[]; pages: number}> {
  return withStores(
    [STORE_PAGES, STORE_FOLDERS],
    'readwrite',
    async (store, folders) => {
      const answers: FolderRestore[] = [];
      for (const each of removal.folders) {
        answers.push(await reviveFolder(store, folders, userId, each));
      }
      return {
        folders: answers,
        pages: await revivePages(store, userId, removal.pages),
      };
    },
  );
}
