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
 * character (zero-width spaces and joiners, direction marks), not a mark
 * that only combines with another (alone it shows nothing), not a Hangul
 * filler and not the blank braille pattern (final review FR14).
 */
const SHOWN_CHARACTER = /[^\s\p{Cf}\p{M}\u115f\u1160\u3164\uffa0\u2800]/u;

/**
 * What a name's key leaves out: characters that do not show or only
 * change how the one before them is drawn (format characters such as
 * zero-width spaces, joiners, direction marks and soft hyphens; the
 * combining grapheme joiner; variation selectors, as an emoji's U+FE0F),
 * Hangul fillers and the blank braille pattern. Two names that differ by
 * those alone look the same (FR14).
 */
const UNSEEN_CHARACTERS =
  /[\p{Cf}\u034f\ufe00-\ufe0f\u{e0100}-\u{e01ef}\u115f\u1160\u3164\uffa0\u2800]/gu;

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
 * 863ec6c: uniqueness, case_sensitive false), and characters that do not
 * show aside (UNSEEN_CHARACTERS), so two folders never look alike. Only
 * the key: the name is kept as it was cleaned.
 * @param name A cleaned name.
 */
export function folderNameKey(name: string): string {
  return name.replace(UNSEEN_CHARACTERS, '').toLowerCase();
}

/**
 * Follows a page's `folderId` to the live folder it means: the folder
 * itself, or the one a sync merged it into. Null when it means none: no
 * folder, a removed or purged one, or one never seen here; the page then
 * shows in no folder, though its record keeps the id (F.1: a page changed
 * on another device after its folder was removed stays, in no folder).
 * For one id; where many pages are resolved against one map, folderResolver
 * walks each chain of merges once.
 * @param folders The account's folders, removed ones included, by id.
 * @param id A page's folderId.
 */
export function resolveFolder(
  folders: ReadonlyMap<string, FolderRecord>,
  id: string | undefined,
): string | null {
  return folderResolver(folders)(id);
}

/**
 * A resolveFolder that remembers: every id it passes on the way to an
 * answer gets that answer, so resolving every page of an account walks
 * each chain of merges once, however long a file made it (final review
 * FR1: a chain of 50,000 removals, walked again for each of 10,000 pages,
 * held the list page for 50 s). For one map, read once: a map changed
 * after the first call is not seen.
 * @param folders The account's folders, removed ones included, by id.
 * @return The folder id a page's folderId means, as resolveFolder gives it.
 */
export function folderResolver(
  folders: ReadonlyMap<string, FolderRecord>,
): (id: string | undefined) => string | null {
  const known = new Map<string, string | null>();
  return id => {
    const path: string[] = [];
    const onPath = new Set<string>();
    let at = id;
    let live: string | null = null;
    while (at !== undefined) {
      if (known.has(at)) {
        live = known.get(at)!;
        break;
      }
      // Round a cycle of merges: no live folder at the end of it.
      if (onPath.has(at)) break;
      onPath.add(at);
      path.push(at);
      const folder = folders.get(at);
      if (!folder) break;
      if (isActiveFolder(folder)) {
        live = at;
        break;
      }
      at = folder.mergedInto;
    }
    for (const step of path) known.set(step, live);
    return live;
  };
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

/** @return The folders by id. */
export function byId<T extends {id: string}>(
  records: readonly T[],
): Map<string, T> {
  return new Map(records.map(record => [record.id, record]));
}
