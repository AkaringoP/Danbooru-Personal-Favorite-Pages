// Import: writing the plan (phase 2, T2.4 #7; PLAN D10).
import {
  ENTRY_LIMIT,
  FOLDER_LIMIT,
  FOLDERS_FULL_ERROR,
  FULL_ERROR,
  LOG_PREFIX,
  STORE_FOLDERS,
  STORE_PAGE_STATE,
  STORE_PAGES,
  STORE_SETTINGS,
} from '../../config';
import {type FolderRecord, isActiveFolder} from '../../model/folder';
import type {User} from '../../model/user';
import {newId, requestToPromise, withStores} from '../../storage/db';
import {isWatched, type PageRecord} from '../../model/record';
import type {PageState} from '../../model/page-state';
import {
  forgetPageState,
  handOnPageState,
  noteNewItems,
  putWatchState,
} from '../../storage/page-state';
import {listAllFolders} from '../../storage/folders';
import {getAllForUser, listAllRecords} from '../../storage/pages';
import {getFoldersForUser} from '../../storage/scope';
import type {FolderEntry, ReadImport} from './parse';
import {planAdd, planSync, savedAfter} from './plan';
import {folderChanges, foldersAfter, planFolders} from './plan-folders';

/**
 * The file's folders that may be written here: not one whose id is
 * another account's folder on this browser, nor a page's (final review
 * FR13). Left out before planning, so the counts and the limits leave
 * them out too (FR18); the pages that name one show in no folder.
 * @param pages The pages store.
 * @param folders The folders store.
 * @param user
 * @param entries
 */
async function writableFolders(
  pages: IDBObjectStore,
  folders: IDBObjectStore,
  user: User,
  entries: FolderEntry[],
): Promise<FolderEntry[]> {
  const blocked = await Promise.all(
    entries.map(async entry => {
      const [folder, page]: [FolderRecord | undefined, unknown] =
        await Promise.all([
          requestToPromise(folders.get(entry.id)),
          requestToPromise(pages.get(entry.id)),
        ]);
      return (
        (folder !== undefined && folder.userId !== user.id) ||
        page !== undefined
      );
    }),
  );
  if (blocked.includes(true)) {
    console.warn(LOG_PREFIX, 'import: folder ids taken on this browser');
  }
  return entries.filter((_, i) => !blocked[i]);
}

/**
 * The file's folders Apply would write (writableFolders), read without a
 * write transaction, so the preview counts and lists what Apply does
 * (review of FR18).
 * @param user
 * @param entries
 */
export function writableFolderEntries(
  user: User,
  entries: FolderEntry[],
): Promise<FolderEntry[]> {
  return withStores(
    [STORE_PAGES, STORE_FOLDERS],
    'readonly',
    (pages, folders) => writableFolders(pages, folders, user, entries),
  );
}

/**
 * Applies an import in one transaction, planned again on what is stored
 * at that moment (another tab may have changed it since the preview). A
 * record id that belongs to another account on this browser is never
 * written over: such a page gets a new id. A page deleted for good or
 * given another address loses its state (feature B), and one no longer
 * watched its starting point (feature C); a record that takes the place
 * of one here at the same address takes its state over. Any failure
 * leaves the list as it was. A Sync import merges the folders in the same
 * transaction (feature F); a folder id that is another account's on this
 * browser, or a page's, is not written over, and its pages show in no
 * folder (writableFolders). An Add
 * puts its pages in the folder IMPORT_FOLDER_NAME, made in the same
 * transaction when there is none (planAdd; F-7, F-14). Past
 * ENTRY_LIMIT pages it throws FULL_ERROR, past FOLDER_LIMIT folders
 * FOLDERS_FULL_ERROR.
 *
 * The plan is made once before, without a write transaction: an import
 * that changes nothing (most syncs) then writes nothing, and nobody is
 * told the list changed (pageWriteListeners).
 * @param user
 * @param parsed What parseImport returned.
 * @param options Add mode.
 * @return The counts; `folders`, the folders it changed (folderChanges).
 */
export async function applyImport(
  user: User,
  parsed: ReadImport,
  options: {includeMemos: boolean; skip: Set<string>},
): Promise<Record<string, number>> {
  const planFor = (
    local: PageRecord[],
    folders: FolderRecord[],
    incoming = parsed.mode === 'sync' ? parsed.folders : null,
  ) =>
    parsed.mode === 'sync'
      ? {
          pages: planSync(
            user.id,
            local,
            parsed.pages,
            parsed.folders !== null,
          ),
          folders: planFolders(user.id, folders, incoming),
        }
      : {
          pages: planAdd(user.id, local, parsed.pages, {
            ...options,
            now: Date.now(),
            folders,
          }),
          folders: null,
        };
  // `folders` only when the folders changed, so the counts of a list
  // without folders read as before.
  const counted = ({pages, folders}: ReturnType<typeof planFor>) => {
    const changed = folders ? folderChanges(folders) : 0;
    return changed ? {...pages.counts, folders: changed} : pages.counts;
  };
  const [records, folders] = await Promise.all([
    listAllRecords(user.id),
    listAllFolders(user.id),
  ]);
  const first = planFor(records, folders);
  if (
    !first.pages.puts.length &&
    !first.pages.deletes.length &&
    !first.folders?.puts.length &&
    !first.folders?.drops.length
  ) {
    return counted(first);
  }
  return withStores(
    [STORE_PAGES, STORE_PAGE_STATE, STORE_SETTINGS, STORE_FOLDERS],
    'readwrite',
    async (store, state, settings, folderStore) => {
      const local = await getAllForUser(store, user.id);
      const ownFolders = await getFoldersForUser(folderStore, user.id);
      const whole = planFor(
        local,
        ownFolders,
        parsed.mode === 'sync' && parsed.folders
          ? await writableFolders(store, folderStore, user, parsed.folders)
          : null,
      );
      const plan = whole.pages;
      if (savedAfter(local, plan) > ENTRY_LIMIT) throw new Error(FULL_ERROR);
      if (whole.folders && foldersAfter(whole.folders) > FOLDER_LIMIT) {
        throw new Error(FOLDERS_FULL_ERROR);
      }
      // An Add's folder, made with its pages (F-14).
      const into = 'into' in plan ? plan.into : null;
      if (into?.made) {
        if (ownFolders.filter(isActiveFolder).length >= FOLDER_LIMIT) {
          throw new Error(FOLDERS_FULL_ERROR);
        }
        await requestToPromise(folderStore.add(into.folder));
      }
      if (whole.folders) {
        await Promise.all([
          ...whole.folders.drops.map(id =>
            requestToPromise(folderStore.delete(id)),
          ),
          ...whole.folders.puts.map(folder =>
            requestToPromise(folderStore.put(folder)),
          ),
        ]);
      }
      const own = new Map(local.map(record => [record.id, record]));
      const ownByUrl = new Map(local.map(record => [record.url, record]));
      const deleted = new Set(plan.deletes.filter(id => own.has(id)));
      const moved = plan.puts
        .filter(record => {
          const before = own.get(record.id);
          return before !== undefined && before.url !== record.url;
        })
        .map(record => record.id);
      // Each step's requests are made all at once and then waited for
      // together: a wait per request is a turn of the event loop, and
      // 10,000 of them took seconds (final review R37). A transaction
      // answers its requests in the order made.
      // An address is one record's at a time (the unique index), so every
      // record that leaves its address goes first: two pages may swap
      // addresses, or one take the address another just left.
      await Promise.all(
        [...deleted, ...moved].map(id => requestToPromise(store.delete(id))),
      );
      // A record id that is another account's on this browser, or a
      // folder's (final review FR13).
      const taken = await Promise.all(
        plan.puts.map(
          async record =>
            !own.has(record.id) &&
            ((await requestToPromise(store.get(record.id))) !== undefined ||
              (await requestToPromise(folderStore.get(record.id))) !==
                undefined),
        ),
      );
      const written = plan.puts.map((record, i) => {
        // What this device had for the page: the record itself, or the
        // one that gave way to it at the same address.
        const stood = ownByUrl.get(record.url);
        const before =
          own.get(record.id) ||
          (stood && deleted.has(stood.id) ? stood : undefined);
        if (taken[i]) record.id = newId();
        return {record, before};
      });
      await Promise.all(
        written.map(({record}) => requestToPromise(store.put(record))),
      );
      const handed = new Map<string, PageState>();
      await Promise.all(
        written.map(async ({record, before}) => {
          if (!before) return;
          // The same page under another id (saved on two devices) keeps
          // what this device learned about its address.
          if (before.id !== record.id) {
            const moved = await handOnPageState(
              state,
              user.id,
              before.id,
              record.id,
            );
            if (moved) handed.set(record.id, moved);
          }
          // A watch turned off (or removed) on another device drops this
          // device's starting point too (feature C).
          if (isWatched(before) && !isWatched(record)) {
            await putWatchState(state, user.id, record.id, null);
          }
        }),
      );
      await noteNewItems(settings, user.id, handed);
      await forgetPageState(state, [...deleted, ...moved]);
      return counted(whole);
    },
  );
}
