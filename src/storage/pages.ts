// The pages store: every function takes the account id and reads through
// a per-user index (phase 2, T2.4 #4).
import {
  ENTRY_LIMIT,
  FULL_ERROR,
  SITE_ORIGIN,
  STORE_FOLDERS,
  STORE_PAGE_STATE,
  STORE_PAGES,
  TOMBSTONE_TTL_MS,
  WATCH_LIMIT,
} from '../config';
import {byId, FolderRecord, foldersInUse} from '../model/folder';
import {latestByDefault, latestKind, withLatest} from '../model/latest';
import {isSeenId} from '../model/page-state';
import {
  ActiveRecord,
  isActive,
  isPinned,
  isWatched,
  PageRecord,
  sameContent,
  withFolder,
  withTagMemo,
  withWatch,
} from '../model/record';
import {cleanMemo, cleanTitle, fallbackTitle} from '../model/title';
import {classify, SanitizedUrl, sanitizeUrl} from '../model/url';
import type {UserId} from '../model/user';
import {canHoldWatch} from '../model/watch';
import {newId, requestToPromise, withStore, withStores} from './db';
import {forgetPageState, putWatchState} from './page-state';
import {
  folderNamed,
  getAllForUser,
  getFoldersForUser,
  pinnedPlace,
  requireRoomFor,
  storedFolderAt,
  targetFolder,
  tombstonePages,
  topSortOrder,
  untouchedRemovals,
} from './scope';

export {getAllForUser};

/** @return The record saved under `url`, tombstone or not. */
export async function getRecordByUrl(
  store: IDBObjectStore,
  userId: UserId,
  url: SanitizedUrl,
): Promise<PageRecord | null> {
  const record = await requestToPromise(
    store.index('by_user_url').get([userId, url]),
  );
  return record || null;
}

/**
 * Validates a URL through the single save gate (PLAN D13).
 * @param url
 * @return The sanitized URL.
 */
export function requireSavableUrl(url: string): SanitizedUrl {
  const checked = sanitizeUrl(url);
  if (!checked.ok) throw new Error(`url rejected: ${checked.reason}`);
  return checked.url;
}

/** @return Active pages, in no particular order. */
export function listPages(userId: UserId): Promise<ActiveRecord[]> {
  return withStore(STORE_PAGES, 'readonly', async store =>
    (await getAllForUser(store, userId)).filter(isActive),
  );
}

/**
 * The account's saved pages under one path, through the address index,
 * so the rest of the list is not read.
 * @param userId
 * @param path e.g. `/wiki_pages/`
 */
export function listPagesAt(
  userId: UserId,
  path: string,
): Promise<ActiveRecord[]> {
  const prefix = SITE_ORIGIN + path;
  return withStore(STORE_PAGES, 'readonly', async store => {
    const records: PageRecord[] = await requestToPromise(
      store
        .index('by_user_url')
        .getAll(
          IDBKeyRange.bound([userId, prefix], [userId, `${prefix}\uffff`]),
        ),
    );
    return records.filter(isActive);
  });
}

/** Every record including tombstones, for Sync export and import (D10). */
export function listAllRecords(userId: UserId): Promise<PageRecord[]> {
  return withStore(STORE_PAGES, 'readonly', store =>
    getAllForUser(store, userId),
  );
}

/**
 * @param userId
 * @param url A sanitized URL.
 * @return The active page saved under `url`, or null.
 */
export function getPageByUrl(
  userId: UserId,
  url: SanitizedUrl,
): Promise<ActiveRecord | null> {
  return withStore(STORE_PAGES, 'readonly', async store => {
    const record = await getRecordByUrl(store, userId, url);
    return record && isActive(record) ? record : null;
  });
}

/**
 * The account's saved entry for `url`. On a forum topic page this falls
 * back to the topic's latest-page entry, so the topic counts as saved on
 * whichever page it is open (Resolved 34); a report likewise falls back
 * to its latest-date entry, whatever end date it shows (Resolved 48).
 * @param userId
 * @param url A sanitized URL.
 */
export async function findSavedPage(
  userId: UserId,
  url: SanitizedUrl,
): Promise<ActiveRecord | null> {
  const exact = await getPageByUrl(userId, url);
  if (exact || !latestKind(url)) return exact;
  const latest = withLatest(url, true);
  return latest === url ? null : getPageByUrl(userId, latest);
}

/**
 * What saving the page being viewed stores by default: following its
 * newest state where it can (latestByDefault), as the dialog's box
 * starts out.
 * @param url A sanitized URL.
 */
export function defaultSaveUrl(
  url: SanitizedUrl,
  openLatest = true,
): SanitizedUrl {
  return openLatest && latestByDefault(url) ? withLatest(url, true) : url;
}

/** @return Number of active pages. */
export async function countPages(userId: UserId): Promise<number> {
  return (await listPages(userId)).length;
}

/**
 * Saves `url` for the account. Creates a record, revives the URL's
 * tombstone (keeping its id so other devices merge it), or, when another
 * tab saved the same URL first, updates that record instead of failing on
 * the unique index. New and revived entries go to the top (Resolved 7) of
 * the folder given, or of the pages in no folder. Title and memo are
 * cleaned as an import cleans them (cleanText). A save that changes
 * nothing writes nothing, so the record's `updatedAt` stays and no sync
 * follows.
 * @param userId
 * @param fields `folderId`: the folder it goes into, null for none
 *     (feature F); left out, a new page goes into none and a saved one
 *     stays where it is. A saved page moved to another folder goes to
 *     the top of it, unpinned. `folderName`, in place of `folderId`: the
 *     folder of that name, made in the same transaction when there is
 *     none (folderNamed).
 * @return The stored record.
 */
export async function savePage(
  userId: UserId,
  {
    url,
    title,
    memo = '',
    tagMemo,
    folderId,
    folderName,
  }: {
    url: string;
    title: string;
    memo?: string;
    tagMemo?: boolean;
    folderId?: string | null;
    folderName?: string;
  },
): Promise<PageRecord> {
  const cleanUrl = requireSavableUrl(url);
  const now = Date.now();
  const values = {
    url: cleanUrl,
    title: cleanTitle(title) || fallbackTitle(cleanUrl),
    memo: cleanMemo(memo),
    type: classify(cleanUrl),
  };
  return withStores(
    [STORE_PAGES, STORE_FOLDERS],
    'readwrite',
    async (store, folders) => {
      const existing = await getRecordByUrl(store, userId, cleanUrl);
      const target = await chosenFolder(
        store,
        folders,
        userId,
        {folderId, folderName},
        now,
      );
      let record: PageRecord;
      if (existing && isActive(existing)) {
        record = withTagMemo({...existing, ...values, updatedAt: now}, tagMemo);
        if (target !== undefined) {
          record = await placedIn(store, folders, userId, record, target, now);
        }
        if (sameContent(existing, record)) return existing;
      } else {
        // A new page (or one back from removal) needs room (Resolved 53);
        // editing a saved one does not. The records are counted first, so
        // the list is read only when removals may be what fills it (final
        // review R40).
        const records = await requestToPromise(
          store.index('by_user').count(IDBKeyRange.only(userId)),
        );
        if (
          records >= ENTRY_LIMIT &&
          (await getAllForUser(store, userId)).filter(isActive).length >=
            ENTRY_LIMIT
        ) {
          throw new Error(FULL_ERROR);
        }
        // Unpinned, so it lands just under the pinned pages, which are
        // shown first whatever their sortOrder (Resolved 52).
        const placement = {
          sortOrder: await topSortOrder(store, folders, userId),
          pinned: false,
          createdAt: now,
          updatedAt: now,
          deletedAt: null,
        };
        // Saved again, a removed page starts unwatched, as a new one does.
        record = withWatch(
          existing
            ? {...existing, ...values, ...placement}
            : {id: newId(), userId, ...values, ...placement},
          false,
        );
        // Its folder is stamped when one is given, and on a revival (F-13):
        // an older copy of the record elsewhere may still name a folder it
        // was in. A new page in no folder has no other copy, and stays a
        // record as v2.4 wrote it, so a list without folders syncs as before.
        if (existing || target)
          record = withFolder(record, target?.id ?? null, now);
      }
      // Only when the dialog asked: a quick save leaves it as it was.
      record = withTagMemo(record, tagMemo);
      await requestToPromise(store.put(record));
      return record;
    },
  );
}

/**
 * @param pages The pages store.
 * @param folders The folders store.
 * @param userId
 * @param choice A folder by id (null for none) or by name; neither, none
 *     chosen.
 * @param now
 * @return The live folder chosen, null for none, undefined for no choice.
 */
async function chosenFolder(
  pages: IDBObjectStore,
  folders: IDBObjectStore,
  userId: UserId,
  {folderId, folderName}: {folderId?: string | null; folderName?: string},
  now: number,
): Promise<FolderRecord | null | undefined> {
  if (folderName !== undefined) {
    return folderNamed(pages, folders, userId, folderName, now);
  }
  return folderId === undefined
    ? undefined
    : targetFolder(folders, userId, folderId);
}

/**
 * @param pages The pages store.
 * @param folders The folders store.
 * @param userId
 * @param record An active page.
 * @param target The live folder it is to be in, null for none.
 * @param now
 * @return The record as it is there: unchanged when it is there already,
 *     else at the top of it, unpinned, with `folderAt` and `updatedAt`
 *     stamped now.
 */
async function placedIn(
  pages: IDBObjectStore,
  folders: IDBObjectStore,
  userId: UserId,
  record: PageRecord,
  target: FolderRecord | null,
  now: number,
): Promise<PageRecord> {
  const id = target?.id ?? null;
  // There already: in it, in a folder merged into it, or (for none) in a
  // folder since removed. Its record is left as it is.
  const at = await storedFolderAt(folders, userId, record.folderId);
  if ((at?.id ?? null) === id) return record;
  return withFolder(
    {
      ...record,
      sortOrder: await topSortOrder(pages, folders, userId),
      pinned: false,
      updatedAt: now,
    },
    id,
    now,
  );
}

/**
 * Edits an active page. A new URL goes through the save gate; if another
 * active page already uses it the edit is refused, and if a tombstone holds
 * it the tombstone is dropped so the unique index stays satisfied. A new
 * URL also clears the page's state, and the dropped tombstone's. An edit
 * that changes nothing writes nothing (the record's `updatedAt` stays).
 * @param userId
 * @param id
 * @param changes `folderId`: the folder it goes into, null for none
 *     (feature F): to the top of it, unpinned, as savePage moves one.
 *     `folderName`, in place of `folderId`: as savePage takes it.
 * @param report Told whether the write unpinned the page (a move does),
 *     as stored at that moment, not as the caller last read it (review
 *     of FR24: a pin set in another tab meanwhile).
 * @return The stored record.
 */
export async function updatePage(
  userId: UserId,
  id: string,
  changes: {
    url?: string;
    title?: string;
    memo?: string;
    tagMemo?: boolean;
    folderId?: string | null;
    folderName?: string;
  },
  report?: {unpinned: boolean},
): Promise<PageRecord> {
  const newUrl =
    changes.url === undefined ? null : requireSavableUrl(changes.url);
  return withStores(
    [STORE_PAGES, STORE_PAGE_STATE, STORE_FOLDERS],
    'readwrite',
    async (store, state, folders) => {
      const record: PageRecord | undefined = await requestToPromise(
        store.get(id),
      );
      if (!record || record.userId !== userId || !isActive(record)) {
        throw new Error('page not found');
      }
      const now = Date.now();
      let next: PageRecord = {...record, updatedAt: now};
      if (newUrl !== null && newUrl !== record.url) {
        const holder = await getRecordByUrl(store, userId, newUrl);
        if (holder && isActive(holder)) throw new Error('url already saved');
        if (holder) await requestToPromise(store.delete(holder.id));
        await forgetPageState(state, holder ? [id, holder.id] : [id]);
        next.url = newUrl;
        next.type = classify(newUrl);
      }
      if (changes.title !== undefined) {
        next.title = cleanTitle(changes.title) || fallbackTitle(next.url);
      }
      if (changes.memo !== undefined) {
        next.memo = cleanMemo(changes.memo);
      }
      const target = await chosenFolder(store, folders, userId, changes, now);
      if (target !== undefined) {
        next = await placedIn(store, folders, userId, next, target, now);
      }
      // An address that cannot be watched drops the watch; its starting
      // point went with the old address's state.
      const stored = withWatch(withTagMemo(next, changes.tagMemo));
      if (sameContent(record, stored)) return record;
      await requestToPromise(store.put(stored));
      if (report) report.unpinned = isPinned(record) && !isPinned(stored);
      return stored;
    },
  );
}

/** What watchPage did. */
export type WatchOutcome = 'watching' | 'gone' | 'unwatchable' | 'full';

/**
 * Starts watching a saved post search or list for new items (feature C),
 * with the newest item Danbooru gave as this device's starting point;
 * that request counts as the page's latest check here.
 * One transaction: the page must still be the account's, not removed and
 * at the address that was asked about, and the account watches at most
 * WATCH_LIMIT pages. A page watched already keeps its starting point.
 * @param userId
 * @param page The page, at the address that was asked about.
 * @param seenId The newest item's id there, 0 when it had none.
 * @return 'watching', or why not.
 */
export async function watchPage(
  userId: UserId,
  page: {id: string; url: string},
  seenId: number,
): Promise<WatchOutcome> {
  if (!isSeenId(seenId)) throw new Error('not an item id');
  return withStores(
    [STORE_PAGES, STORE_PAGE_STATE],
    'readwrite',
    async (store, state): Promise<WatchOutcome> => {
      const record: PageRecord | undefined = await requestToPromise(
        store.get(page.id),
      );
      if (
        !record ||
        record.userId !== userId ||
        !isActive(record) ||
        record.url !== page.url
      ) {
        return 'gone';
      }
      if (isWatched(record)) return 'watching';
      if (!canHoldWatch(record.url)) return 'unwatchable';
      const all = await getAllForUser(store, userId);
      const watched = all.filter(other => isActive(other) && isWatched(other));
      if (watched.length >= WATCH_LIMIT) return 'full';
      await requestToPromise(
        store.put(withWatch({...record, updatedAt: Date.now()}, true)),
      );
      await putWatchState(state, userId, record.id, {
        seenId,
        checkedAt: Date.now(),
      });
      return 'watching';
    },
  );
}

/**
 * Stops watching a page and forgets this device's starting point, in one
 * transaction. The change syncs like an edit.
 * @param userId
 * @param id
 * @return False when the page is gone or was not watched.
 */
export function unwatchPage(userId: UserId, id: string): Promise<boolean> {
  return withStores(
    [STORE_PAGES, STORE_PAGE_STATE],
    'readwrite',
    async (store, state) => {
      const record: PageRecord | undefined = await requestToPromise(
        store.get(id),
      );
      if (
        !record ||
        record.userId !== userId ||
        !isActive(record) ||
        !isWatched(record)
      ) {
        return false;
      }
      await requestToPromise(
        store.put(withWatch({...record, updatedAt: Date.now()}, false)),
      );
      await putWatchState(state, userId, id, null);
      return true;
    },
  );
}

/** Deletes a page by turning it into a tombstone (PLAN D1-6). */
export async function deletePage(userId: UserId, id: string): Promise<void> {
  await deletePages(userId, [id]);
}

/**
 * Deletes several pages in one transaction, all or none (Resolved 32).
 * Ids of other accounts or of pages already deleted are skipped. A
 * removed page is no longer watched (feature C).
 * @param userId
 * @param ids
 * @return How many pages were deleted.
 */
export async function deletePages(
  userId: UserId,
  ids: string[],
): Promise<number> {
  return (await removePages(userId, ids)).pages.length;
}

/** What a removal took away, so Undo can put it back. */
export interface Removal {
  /** The records as they were before the removal. */
  pages: PageRecord[];
  /** The removal's time: the tombstones' `deletedAt` and `updatedAt`. */
  at: number;
}

/**
 * Deletes several pages as deletePages does.
 * @param userId
 * @param ids
 * @return The records removed, as they were, and when.
 */
export function removePages(userId: UserId, ids: string[]): Promise<Removal> {
  return withStores(
    [STORE_PAGES, STORE_PAGE_STATE],
    'readwrite',
    async (store, state) => {
      const now = Date.now();
      const records: Array<PageRecord | undefined> = await Promise.all(
        [...new Set(ids)].map(id => requestToPromise(store.get(id))),
      );
      const removed = records.filter(
        (record): record is PageRecord =>
          record !== undefined && record.userId === userId && isActive(record),
      );
      await tombstonePages(store, state, userId, removed, now);
      return {pages: removed, at: now};
    },
  );
}

/**
 * Undoes a removal (user request, 2026-12-04): puts back each page as it
 * was, title, memo, place, pin, folder and watch, with a new `updatedAt`,
 * so a sync carries it back too. Only a tombstone nothing touched since is
 * put back: one saved again, synced over or purged is left as it is. A
 * watch comes back without its starting point, which the next check
 * takes. A page whose folder was removed since shows in no folder.
 * @param userId
 * @param removal What removePages answered.
 * @return How many pages came back.
 */
export function restorePages(
  userId: UserId,
  removal: Removal,
): Promise<number> {
  return withStore(STORE_PAGES, 'readwrite', async store => {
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
  });
}

/**
 * Hard-deletes tombstones older than `olderThanMs`, with their state, and
 * removed folders as old (feature F) but those a page still reads
 * through (foldersInUse). Looks first without a write
 * transaction: there is rarely anything to purge, and a write to the
 * pages or folders store tells every listener the list changed
 * (pageWriteListeners).
 * @param userId
 * @param olderThanMs
 * @return How many tombstones were removed, pages and folders.
 */
export async function purgeTombstones(
  userId: UserId,
  olderThanMs: number = TOMBSTONE_TTL_MS,
): Promise<number> {
  const cutoff = Date.now() - olderThanMs;
  const expiredOf = <T extends {deletedAt: number | null}>(records: T[]) =>
    records.filter(
      record => record.deletedAt !== null && record.deletedAt <= cutoff,
    );
  const expiredFolders = (folders: FolderRecord[], pages: PageRecord[]) => {
    const used = foldersInUse(byId(folders), pages);
    return expiredOf(folders).filter(folder => !used.has(folder.id));
  };
  const found = await withStores(
    [STORE_PAGES, STORE_FOLDERS],
    'readonly',
    async (pageStore, folderStore) => {
      const pages = await getAllForUser(pageStore, userId);
      const folders = await getFoldersForUser(folderStore, userId);
      return expiredOf(pages).length + expiredFolders(folders, pages).length;
    },
  );
  if (!found) return 0;
  return withStores(
    [STORE_PAGES, STORE_PAGE_STATE, STORE_FOLDERS],
    'readwrite',
    async (store, state, folders) => {
      // Read again: another tab may have purged, or saved one again.
      const pages = await getAllForUser(store, userId);
      const expired = expiredOf(pages);
      const gone = expiredFolders(
        await getFoldersForUser(folders, userId),
        pages,
      );
      await Promise.all([
        ...expired.map(record => requestToPromise(store.delete(record.id))),
        ...gone.map(folder => requestToPromise(folders.delete(folder.id))),
      ]);
      await forgetPageState(
        state,
        expired.map(record => record.id),
      );
      return expired.length + gone.length;
    },
  );
}

/**
 * Gives pages and folders new places in the custom order (PLAN D8-4), in
 * one transaction, all or none: a folder's place is among the pages in
 * no folder (feature F). Only an entry whose place changes is written,
 * with a new `updatedAt`, so the move wins a later Sync merge and the
 * entries left where they were stay as other devices have them. A page's
 * `folderAt` is stamped too: its place is synced with its folder (F-13),
 * so a move here is kept beside a title changed on another device later.
 * @param userId
 * @param places Page or folder ids with their new sortOrder.
 */
export function reorderPages(
  userId: UserId,
  places: Array<[id: string, sortOrder: number]>,
): Promise<void> {
  return withStores(
    [STORE_PAGES, STORE_FOLDERS],
    'readwrite',
    async (store, folders) => {
      const now = Date.now();
      for (const [id, sortOrder] of places) {
        const page: PageRecord | undefined = await requestToPromise(
          store.get(id),
        );
        const folder: FolderRecord | undefined = page
          ? undefined
          : await requestToPromise(folders.get(id));
        const record = page ?? folder;
        if (!record || record.userId !== userId || record.deletedAt !== null) {
          throw new Error('page not found');
        }
        if (record.sortOrder === sortOrder) continue;
        await requestToPromise(
          page
            ? store.put(
                withFolder(
                  {...page, sortOrder, updatedAt: now},
                  page.folderId ?? null,
                  now,
                ),
              )
            : folders.put({...folder!, sortOrder, updatedAt: now}),
        );
      }
    },
  );
}

/**
 * Pins a page to the top of its part of the list or unpins it (Resolved
 * 52): the pages of its folder, or the pages in no folder and the folders
 * (feature F). It goes next to where the two halves meet: a newly pinned
 * page to the end of the pinned ones, an unpinned one to the start of the
 * rest.
 * @return The stored record.
 */
export function setPagePinned(
  userId: UserId,
  id: string,
  pinned: boolean,
): Promise<PageRecord> {
  return withStores(
    [STORE_PAGES, STORE_FOLDERS],
    'readwrite',
    async (store, folderStore) => {
      const all = await getAllForUser(store, userId);
      const record = all.find(candidate => candidate.id === id);
      if (!record || !isActive(record)) throw new Error('page not found');
      if (isPinned(record) === pinned) return record;
      const folders = await getFoldersForUser(folderStore, userId);
      const now = Date.now();
      // Its place, with `folderAt` (F-13), as reorderPages stamps it.
      const next = withFolder(
        {
          ...record,
          pinned,
          sortOrder: pinnedPlace(all, folders, record, pinned),
          updatedAt: now,
        },
        record.folderId ?? null,
        now,
      );
      await requestToPromise(store.put(next));
      return next;
    },
  );
}
