// Folders (feature F): one level, a page in one folder or none. A folder
// is a record of its own, so it can be empty, renamed in one write and
// placed among the account's pages in the custom order.
import {
  FOLDER_NAME_MAX,
  FOLDER_REMOVAL_KEEP,
  TEXT_READ_FACTOR,
} from '../config';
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
 * character (zero-width spaces and joiners, direction marks), not one
 * Unicode lets a font draw as nothing (Default_Ignorable_Code_Point:
 * Hangul fillers, variation selectors, Khmer and Mongolian ones), not a
 * mark that only combines with another (alone it shows nothing) and not
 * the blank braille pattern (final review FR14).
 */
const SHOWN_CHARACTER =
  /[^\s\p{Cf}\p{Default_Ignorable_Code_Point}\p{M}\u2800]/u;

/**
 * What a name's key leaves out: characters that do not show or only
 * change how the one before them is drawn (format characters such as
 * zero-width spaces, joiners, direction marks and soft hyphens; whatever
 * else Unicode lets a font draw as nothing: the combining grapheme
 * joiner, variation selectors as an emoji's U+FE0F, Hangul fillers,
 * Khmer and Mongolian ones) and the blank braille pattern. Two names that
 * differ by those alone look the same (FR14; review of FR14: Khmer's and
 * Mongolian's were kept). A joiner between two emoji and the tags of a
 * flag stay (emojiPart): they make another picture.
 */
const UNSEEN_CHARACTERS = /[\p{Cf}\p{Default_Ignorable_Code_Point}\u2800]/gu;

/** An emoji, with its skin tone or U+FE0F, right before a joiner. */
const EMOJI_BEFORE =
  /\p{Extended_Pictographic}(?:[\u{1f3fb}-\u{1f3ff}]|\ufe0f)?$/u;
/** An emoji right after a joiner. */
const EMOJI_AFTER = /^\p{Extended_Pictographic}/u;
/** A flag's tag characters (as England's: a black flag, tags, a cancel). */
const FLAG_TAG = /[\u{e0020}-\u{e007f}]/u;
const FLAG_START = /[\u{1f3f4}\u{e0020}-\u{e007f}]$/u;

/**
 * Whether an unseen character is part of an emoji: a zero-width joiner
 * between two emoji (a family of three is one picture, three people
 * three) or a flag's tag. Left out of the key, they would make two names
 * that look different one (review of FR14).
 * @param char
 * @param at Where it is in `name`.
 * @param name
 */
function emojiPart(char: string, at: number, name: string): boolean {
  const before = name.slice(Math.max(0, at - 4), at);
  if (char === '\u200d') {
    return (
      EMOJI_BEFORE.test(before) && EMOJI_AFTER.test(name.slice(at + 1, at + 3))
    );
  }
  return FLAG_TAG.test(char) && FLAG_START.test(before);
}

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
  return name
    .replace(UNSEEN_CHARACTERS, (char: string, at: number, whole: string) =>
      emojiPart(char, at, whole) ? char : '',
    )
    .toLowerCase();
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

/**
 * The removals past FOLDER_REMOVAL_KEEP, oldest first (by deletedAt, then
 * id): what an account lets go of, so that its folder records still fit
 * in a file at FOLDER_LIMIT live folders (review of FR2). The same for the
 * same records on every device, so a sync lets the same ones go
 * everywhere. A page that named one is then in no folder, as after any
 * purged removal.
 * @param folders An account's folders, removed ones included.
 */
export function removalsPastKeep(
  folders: Iterable<FolderRecord>,
): FolderRecord[] {
  const removals = [...folders].filter(folder => !isActiveFolder(folder));
  const over = removals.length - FOLDER_REMOVAL_KEEP;
  if (over <= 0) return [];
  return removals
    .sort(
      (a, b) =>
        a.deletedAt! - b.deletedAt! || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
    )
    .slice(0, over);
}

/** @return The folders by id. */
export function byId<T extends {id: string}>(
  records: readonly T[],
): Map<string, T> {
  return new Map(records.map(record => [record.id, record]));
}
