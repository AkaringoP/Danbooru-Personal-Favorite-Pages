// Import: the folders of a Sync merge (feature F, F.1 / F.3). Pure: no
// DOM, no storage. Works on copies of the records it is given.
import {
  ActiveFolder,
  FolderRecord,
  folderNameKey,
  folderResolver,
  isActiveFolder,
  removalsPastKeep,
} from '../../model/folder';
import {isPinned} from '../../model/record';
import type {UserId} from '../../model/user';
import type {FolderEntry} from './parse';

/** What a Sync merge does to the folders, for Apply and the preview. */
export type FolderPlan = {
  /** The folders to write, as they are to be stored. */
  puts: FolderRecord[];
  /**
   * Ids of folders here to delete: the oldest removals past
   * FOLDER_REMOVAL_KEEP (removalsPastKeep; review of FR2).
   */
  drops: string[];
  /** Every folder of the account after the merge, by id. */
  merged: Map<string, FolderRecord>;
  /** Names of folders the merge adds here. */
  added: string[];
  /** Folders it renames here. */
  renamed: Array<{before: string; after: string}>;
  /** Names of folders it removes here (not merged into another). */
  removed: string[];
  /** Folders it merges into another of their name (F-8), with its name. */
  joined: Array<{name: string; into: string}>;
  /** Names of folders it moves or pins or unpins here. */
  moved: string[];
  /**
   * Removals of folders this device never had, which it keeps to pass on
   * (a sync that dropped them would write them back for ever), counted
   * for the preview (final review FR2).
   */
  kept: number;
  /**
   * Removals here that now name another folder they were merged into, so
   * the pages that name them read as in another folder (final review
   * FR21: written unlisted, and alone left Apply off).
   */
  repointed: number;
};

/**
 * @param plan
 * @return How many live folders the account has after it.
 */
export function foldersAfter(plan: FolderPlan): number {
  let live = 0;
  for (const folder of plan.merged.values()) {
    if (isActiveFolder(folder)) live++;
  }
  return live;
}

/**
 * @param plan
 * @return How many folders it changes here, as a Sync's counts give it.
 */
export function folderChanges(plan: FolderPlan): number {
  return (
    plan.added.length +
    plan.renamed.length +
    plan.removed.length +
    plan.joined.length +
    plan.moved.length +
    plan.repointed
  );
}

/**
 * @param userId
 * @param entry
 * @return The entry as a record of this account.
 */
function importFolder(userId: UserId, entry: FolderEntry): FolderRecord {
  return {
    id: entry.id,
    userId,
    name: entry.name,
    sortOrder: entry.sortOrder,
    pinned: entry.pinned === true,
    createdAt: entry.createdAt,
    updatedAt: entry.updatedAt,
    deletedAt: entry.deletedAt,
    ...(entry.mergedInto === undefined ? {} : {mergedInto: entry.mergedInto}),
  };
}

/**
 * Orders two versions of one folder that changed in the same millisecond,
 * the same way on every device.
 * @param folder
 */
function tieKey(folder: FolderRecord): string {
  return JSON.stringify([
    folder.deletedAt,
    folder.name,
    folder.sortOrder,
    isPinned(folder),
    folder.createdAt,
    folder.mergedInto ?? '',
    folder.id,
  ]);
}

/** @return Whether `a` changed later than `b`, ties broken alike. */
function changedLater(a: FolderRecord, b: FolderRecord): boolean {
  return a.updatedAt !== b.updatedAt
    ? a.updatedAt > b.updatedAt
    : tieKey(a) > tieKey(b);
}

/** @return Whether two versions of a folder are stored the same. */
export function sameFolder(a: FolderRecord, b: FolderRecord): boolean {
  return tieKey(a) === tieKey(b) && a.updatedAt === b.updatedAt;
}

/**
 * Live folders that share a name become one (F-8, F.1): the one made
 * first (createdAt, then id) stays, and each other one becomes a removal
 * that names it (`mergedInto`), one millisecond after its own last
 * change, so that removal wins over any copy of the version it replaces.
 * The same on every device, whatever it merged first. No page is
 * rewritten: a page that names a folder merged away is in the one kept
 * (resolveFolder). A removal keeps no name, as removeFolder's.
 * @param folders Changed in place.
 */
export function mergeNames(folders: Map<string, FolderRecord>): void {
  const groups = new Map<string, ActiveFolder[]>();
  for (const folder of folders.values()) {
    if (!isActiveFolder(folder)) continue;
    const key = folderNameKey(folder.name);
    const group = groups.get(key);
    if (group) group.push(folder);
    else groups.set(key, [folder]);
  }
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    group.sort(
      (a, b) =>
        a.createdAt - b.createdAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
    );
    const [kept, ...rest] = group;
    for (const folder of rest) {
      const at = folder.updatedAt + 1;
      folders.set(folder.id, {
        ...folder,
        name: '',
        updatedAt: at,
        deletedAt: at,
        mergedInto: kept.id,
      });
    }
  }
}

/**
 * The folders of a Sync merge (F.1): per id the version that changed last
 * wins whole, as a page does; then same names are merged (mergeNames). A
 * file from before folders (`incoming` null) leaves the folders here as
 * they are.
 * @param userId
 * @param local Every folder of the account here.
 * @param incoming The file's folders, or null.
 */
export function planFolders(
  userId: UserId,
  local: readonly FolderRecord[],
  incoming: readonly FolderEntry[] | null,
): FolderPlan {
  const own = new Map(local.map(folder => [folder.id, folder]));
  const merged = new Map(own);
  const plan: FolderPlan = {
    puts: [],
    drops: [],
    merged,
    added: [],
    renamed: [],
    removed: [],
    joined: [],
    moved: [],
    kept: 0,
    repointed: 0,
  };
  if (incoming === null) return plan;
  for (const entry of incoming) {
    const theirs = importFolder(userId, entry);
    const mine = own.get(entry.id);
    merged.set(entry.id, mine && !changedLater(theirs, mine) ? mine : theirs);
  }
  mergeNames(merged);
  // At most FOLDER_REMOVAL_KEEP removals stay, the newest, whoever merges.
  for (const folder of removalsPastKeep(merged.values())) {
    merged.delete(folder.id);
    const mine = own.get(folder.id);
    if (!mine) continue;
    plan.drops.push(folder.id);
    if (isActiveFolder(mine)) plan.removed.push(mine.name);
  }
  const fileHas = new Map(incoming.map(entry => [entry.id, entry]));
  const resolve = folderResolver(merged);
  for (const folder of merged.values()) {
    const mine = own.get(folder.id);
    if (!mine || !sameFolder(mine, folder)) plan.puts.push(folder);
    const [was, is] = [mine, folder].map(
      each => each !== undefined && isActiveFolder(each),
    );
    const theirs = fileHas.get(folder.id);
    if (!mine && !is && theirs && theirs.deletedAt === null) {
      // The file's own folder, merged here into one of its name (review
      // of FR2: counted as a removal kept to pass on).
      const into = resolve(folder.id);
      plan.joined.push({
        name: theirs.name,
        into: into === null ? '' : merged.get(into)!.name,
      });
    } else if (!mine && !is) {
      plan.kept++;
    } else if (!was && !is) {
      if (mine!.mergedInto !== folder.mergedInto) plan.repointed++;
    } else if (!was && is) {
      plan.added.push(folder.name);
    } else if (was && !is) {
      // Its pages are in the folder it was merged into, if that is live.
      const into = resolve(folder.id);
      if (into === null) plan.removed.push(mine!.name);
      else plan.joined.push({name: mine!.name, into: merged.get(into)!.name});
    } else if (was && is && mine!.name !== folder.name) {
      plan.renamed.push({before: mine!.name, after: folder.name});
    } else if (
      was &&
      is &&
      (mine!.sortOrder !== folder.sortOrder ||
        isPinned(mine!) !== isPinned(folder))
    ) {
      plan.moved.push(folder.name);
    }
  }
  return plan;
}
