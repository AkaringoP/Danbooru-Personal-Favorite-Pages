// Folders (feature F): one level, a page in one folder or none. A folder
// is a record of its own, so it can be empty, renamed in one write and
// placed among the account's pages in the custom order.
import {FOLDER_NAME_MAX, TEXT_READ_FACTOR} from '../config';
import {cleanText} from './title';
import type {UserId} from './user';

/** A record of the `folders` store (CLAUDE.md, Data Model). */
export interface FolderRecord {
  id: string;
  userId: UserId;
  /** As cleanFolderName leaves it; one live folder of a name per account. */
  name: string;
  /** Its place among the folders and the pages in no folder. */
  sortOrder: number;
  pinned: boolean;
  createdAt: number;
  updatedAt: number;
  deletedAt: number | null;
  /**
   * Set on a removal when a sync merged two folders of the same name: the
   * folder the pages that name this one are in now (F.1).
   */
  mergedInto?: string;
}

/** A folder that is not a tombstone. */
export type ActiveFolder = FolderRecord & {deletedAt: null};

/** @return Whether the folder is not a tombstone. */
export function isActiveFolder(
  folder: Pick<FolderRecord, 'deletedAt'>,
): folder is ActiveFolder {
  return folder.deletedAt === null;
}

/**
 * A character a name shows: not whitespace, not an invisible format
 * character (zero-width spaces and joiners, direction marks), not a
 * Hangul filler.
 */
const SHOWN_CHARACTER = /[^\s\p{Cf}\u115f\u1160\u3164\uffa0]/u;

/**
 * A folder's name as it is kept: composed (NFC) so that two ways of
 * writing one letter are one name, no hidden or direction-changing
 * characters, whitespace as single spaces, trimmed, at most
 * FOLDER_NAME_MAX characters. Cleaning what was cleaned changes nothing.
 * @param value
 * @return The name; empty when nothing is left that shows (not a name: a
 *     folder that looks unnamed could not be told from a removal).
 */
export function cleanFolderName(value: unknown): string {
  // Only as much as could ever be kept is read, as cleanText reads.
  const text = String(value === null || value === undefined ? '' : value)
    .slice(0, FOLDER_NAME_MAX * TEXT_READ_FACTOR)
    .normalize('NFC');
  const name = cleanText(text, FOLDER_NAME_MAX, false).normalize('NFC');
  return SHOWN_CHARACTER.test(name) ? name : '';
}

/**
 * @param folders The account's folders.
 * @return The live ones as the custom order lists them: pinned first
 *     (Resolved 52), then by place, newer first on a tie, as sortPages
 *     orders pages.
 */
export function foldersInOrder(
  folders: readonly FolderRecord[],
): ActiveFolder[] {
  return folders
    .filter(isActiveFolder)
    .sort(
      (a, b) =>
        Number(b.pinned === true) - Number(a.pinned === true) ||
        a.sortOrder - b.sortOrder ||
        b.createdAt - a.createdAt,
    );
}

/**
 * What two names are compared by: one live folder per name, letter case
 * aside, as Danbooru keeps a user's favorite groups (favorite_group.rb at
 * 863ec6c: uniqueness, case_sensitive false).
 * @param name A cleaned name.
 */
export function folderNameKey(name: string): string {
  return name.toLowerCase();
}

/**
 * Follows a page's `folderId` to the live folder it means: the folder
 * itself, or the one a sync merged it into. Null when it means none: no
 * folder, a removed or purged one, or one never seen here; the page then
 * shows in no folder, though its record keeps the id (F.1: a page changed
 * on another device after its folder was removed stays, in no folder).
 * @param folders The account's folders, removed ones included, by id.
 * @param id A page's folderId.
 */
export function resolveFolder(
  folders: ReadonlyMap<string, FolderRecord>,
  id: string | undefined,
): string | null {
  const seen = new Set<string>();
  let at = id;
  while (at !== undefined && !seen.has(at)) {
    seen.add(at);
    const folder = folders.get(at);
    if (!folder) return null;
    if (isActiveFolder(folder)) return at;
    at = folder.mergedInto;
  }
  return null;
}

/**
 * The merged folders the live pages read through: each folder merged
 * away (`mergedInto`) on the way from a page's folder id to where it
 * leads. Such a removal stays while a page still reads through it,
 * whatever its age: purged, it would send the page to no folder, as pages
 * are never rewritten (F.1). A plain removal leads nowhere either way.
 * @param folders The account's folders, removed ones included, by id.
 * @param pages The account's pages.
 */
export function foldersInUse(
  folders: ReadonlyMap<string, {mergedInto?: string}>,
  pages: ReadonlyArray<{folderId?: string; deletedAt: number | null}>,
): Set<string> {
  const used = new Set<string>();
  const seen = new Set<string>();
  for (const page of pages) {
    if (page.deletedAt !== null) continue;
    let at = page.folderId;
    while (at !== undefined && !seen.has(at)) {
      seen.add(at);
      const next = folders.get(at)?.mergedInto;
      if (next !== undefined) used.add(at);
      at = next;
    }
  }
  return used;
}

/**
 * @param folders The account's folders, by id.
 * @return A resolver for page records against them.
 */
export function folderResolver(
  folders: ReadonlyMap<string, FolderRecord>,
): (page: {folderId?: string}) => string | null {
  return page => resolveFolder(folders, page.folderId);
}

/** @return The folders by id. */
export function byId<T extends {id: string}>(
  records: readonly T[],
): Map<string, T> {
  return new Map(records.map(record => [record.id, record]));
}
