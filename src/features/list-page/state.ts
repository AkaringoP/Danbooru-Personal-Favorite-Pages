// The list view's shared state: what its parts (view, selection, row
// menu, drag) read and write (task L).
import type {SortDir, SortMode} from '../../config';
import type {ActiveFolder, FolderRecord} from '../../model/folder';
import {customOrder} from '../../model/order';
import {showsNew, type PageState} from '../../model/page-state';
import type {ActiveRecord} from '../../model/record';
import {describeStatus, type PageStatus} from '../../model/status';
import type {User} from '../../model/user';
import {app} from '../../registry';
import {makeElement} from '../../ui/dom';
import {defaultOrder} from '../order';
import {folderFromUrl, pageNumberFromUrl} from './address';

/** @return Rows per list page (Resolved 30; Settings, 2026-12-03). */
export function pageSize(): number {
  return app.settings.pageSize;
}

/** What the list view's parts share; only view.ts writes to it. */
export interface ListState {
  readonly user: User;
  /** The table and paginator, replaced on every render. */
  readonly content: HTMLElement;
  pages: ActiveRecord[];
  /** How the pages that have a stored state show, by id (feature B). */
  statuses: Map<string, PageStatus>;
  /** The stored states, by page id (watches and unread topics, feature C). */
  pageStates: Map<string, PageState>;
  /** Watched pages past the first WATCH_LIMIT: not checked. */
  unchecked: Set<string>;
  /** Cached artist names, for the new posts of watched artist pages. */
  artistNames: Map<number, string>;
  /** Every folder of the account, removed ones included, by id (F). */
  folders: Map<string, FolderRecord>;
  /** The live folders. */
  liveFolders: ActiveFolder[];
  /** The live folder each page is in, by page id; null for none. */
  pageFolders: Map<string, string | null>;
  /** This browser's recent folders, newest first (F.5d: a drag's strip). */
  recentFolders: string[];
  /** The folder on view (?folder=); null for the top of the list. */
  folderId: string | null;
  /** "Unfiled": at the top, only the pages in no folder (F-10). */
  unfiledOnly: boolean;
  /** Whether `pages` holds the stored list yet. */
  loaded: boolean;
  mode: SortMode;
  dir: SortDir;
  query: string;
  /** "Stale only": just the pages that are dimmed, struck or asking. */
  staleOnly: boolean;
  /** "New only": just the watched pages with new items (feature C). */
  newOnly: boolean;
  /** The list page shown, 1-based; kept in the address as ?page=. */
  pageNumber: number;
  /** Set while a move is being written, so moves never overlap. */
  committing: boolean;
}

/**
 * @param user
 * @return The state of a list view just built.
 */
export function createListState(user: User): ListState {
  const {mode, dir}: {mode: SortMode; dir: SortDir} = defaultOrder();
  return {
    user,
    content: makeElement('div', {className: 'pfp-list'}),
    pages: [],
    statuses: new Map(),
    pageStates: new Map(),
    unchecked: new Set(),
    artistNames: new Map(),
    folders: new Map(),
    liveFolders: [],
    pageFolders: new Map(),
    recentFolders: [],
    folderId: folderFromUrl(),
    unfiledOnly: false,
    loaded: false,
    mode,
    dir,
    query: '',
    staleOnly: false,
    newOnly: false,
    pageNumber: pageNumberFromUrl(),
    committing: false,
  };
}

const NO_STATUS = describeStatus(undefined);

/**
 * @param state
 * @param id A page id.
 * @return How the page shows.
 */
export function statusOf(state: ListState, id: string): PageStatus {
  return state.statuses.get(id) || NO_STATUS;
}

/**
 * @param state
 * @param page
 * @return Whether the page shows NEW (showsNew).
 */
export function hasNews(state: ListState, page: ActiveRecord): boolean {
  return showsNew(page, state.pageStates.get(page.id));
}

/**
 * @param state
 * @return Position of the first row shown in the order.
 */
export function pageOffset(state: ListState): number {
  return (state.pageNumber - 1) * pageSize();
}

/**
 * Rows move (drag, ⋯ moves) only in the custom order with no
 * filter: in a filtered part of the list, where a row lands among the
 * hidden ones is undefined (PLAN D8). "Stale only" and "New only" are
 * filters too.
 * @param state
 */
export function canMoveRows(state: ListState): boolean {
  return (
    state.mode === 'custom' &&
    !state.query.trim() &&
    !state.staleOnly &&
    !state.newOnly &&
    !state.unfiledOnly
  );
}

/**
 * @param state
 * @return The rows of the table on view, folders' too.
 */
export function tableRows(state: ListState): HTMLElement[] {
  return [...state.content.querySelectorAll<HTMLElement>('tbody > tr.pfp-row')];
}

/**
 * @param state
 * @return The pages' rows on view: the ones a tick selects (a folder row
 *     has none, F-16).
 */
export function pageRows(state: ListState): HTMLElement[] {
  return tableRows(state).filter(row => !row.classList.contains(FOLDER_ROW));
}

/** The class a folder's row carries. */
export const FOLDER_ROW = 'pfp-folder-row';

/** A row of the list: a page, or at the top of the list a folder (F). */
export type ListEntry = ActiveRecord | ActiveFolder;

/** @return Whether the entry is a folder. */
export function isFolderEntry(entry: ListEntry): entry is ActiveFolder {
  return !('url' in entry);
}

/**
 * @param state
 * @param page
 * @return The live folder the page is in; null for none.
 */
export function folderOfPage(state: ListState, page: ActiveRecord) {
  return state.pageFolders.get(page.id) ?? null;
}

/**
 * @param state
 * @return The pages of the part on view: the folder's, or at the top
 *     the pages in no folder.
 */
export function layerPages(state: ListState): ActiveRecord[] {
  return state.pages.filter(
    page => folderOfPage(state, page) === state.folderId,
  );
}

/**
 * @param state
 * @return The part on view in the custom order: in a folder its pages,
 *     at the top the folders and the pages in no folder together (F-5).
 */
export function layerOrder(state: ListState): ListEntry[] {
  const pages: ListEntry[] = layerPages(state);
  return customOrder(
    state.folderId === null ? [...pages, ...state.liveFolders] : pages,
  );
}

/**
 * @param state
 * @return The live folder on view, if any.
 */
export function currentFolder(state: ListState): ActiveFolder | undefined {
  return state.folderId === null
    ? undefined
    : state.liveFolders.find(folder => folder.id === state.folderId);
}
