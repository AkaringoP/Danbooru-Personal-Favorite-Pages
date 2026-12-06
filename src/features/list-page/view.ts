// The list page's view: filter, sort and the table of rows (phase 2,
// T2.4 #10; PLAN D5, D8). The selection, paginator, row menu and pointer
// drag are modules of their own around a shared state object (task L).
import {
  FILTER_DELAY_FROM,
  FILTER_DELAY_MS,
  LOG_PREFIX,
  MOBILE_QUERY,
  SORT_MODES,
  TYPE_CHIP_SHORT,
  WATCH_LIMIT,
} from '../../config';
import type {ListLayout, SortMode} from '../../config';
import {
  byId,
  folderResolver,
  isActiveFolder,
  resolveFolder,
} from '../../model/folder';
import type {ActiveFolder} from '../../model/folder';
import {openableUrl} from '../../model/latest';
import {
  filterPages,
  listOrder,
  sortFolders,
  sortPages,
  splitWatched,
} from '../../model/order';
import {isPinned, isWatched} from '../../model/record';
import type {ActiveRecord} from '../../model/record';
import {classify, toSitePath} from '../../model/url';
import type {ListRead, PageState} from '../../model/page-state';
import {describeStatus} from '../../model/status';
import type {User} from '../../model/user';
import {isLastingProblem, watchedNoun, watchProblem} from '../../model/watch';
import {listAllFolders, setFolderPinned} from '../../storage/folders';
import {listPageStates} from '../../storage/page-state';
import {listPages, setPagePinned, updatePage} from '../../storage/pages';
import {readRecentFolders} from '../../storage/settings';
import {notifyPagesChanged} from '../../registry';
import {describeError, isMobileLayout, makeElement} from '../../ui/dom';
import {makeIcon} from '../../ui/icons';
import {makeNewChip, makeStatusChips, makeUncheckedChip} from '../../ui/status';
import {countOf} from '../../ui/text';
import {showToast} from '../../ui/toast';
import {keepAliased, removeAliased, replaceAliased} from '../alias-choice';
import {emptyListMessage, rememberOrder, rememberLayout} from '../order';
import {removeSavedPage} from '../remove-page';
import {openSaveDialog} from '../save-dialog';
import {
  cachedArtistNames,
  followNewItems,
  newItemsHref,
  toggleWatch,
} from '../watch-view';
import {wikiPageUrl} from '../wiki-alias';
import {
  folderFromUrl,
  folderHref,
  listPageHref,
  pageNumberFromUrl,
} from './address';
import {createRowDrag} from './drag';
import type {DropTarget} from './drop';
import {movePage, placeMove} from './move';
import type {MoveRequest} from './move';
import {makePager} from './pager';
import {createRowMenu, moveActions} from './row-menu';
import {
  movePagesShown,
  moveToFolder,
  removeFolderAsked,
  renameFolderAsked,
} from '../folder-actions';
import type {MemoView, RowAction} from './row-menu';
import {createSelection} from './selection';
import {
  pageSize,
  canMoveRows,
  createListState,
  currentFolder,
  FOLDER_ROW,
  folderOfPage,
  hasNews,
  isFolderEntry,
  layerOrder,
  layerPages,
  pageOffset,
  statusOf,
  tableRows,
} from './state';
import type {ListEntry} from './state';

/** The view switch's icons (feature G). */
const VIEW_ICONS = Object.freeze({
  table: 'rows',
  cards: 'cards',
  compact: 'compact',
} as const satisfies Record<ListLayout, Parameters<typeof makeIcon>[0]>);

/** A folder row's counts of the pages in it. */
type FolderTally = {pages: number; fresh: number; stale: number};

/**
 * @param ms
 * @return A <time> showing the date, full time on hover.
 */
function makeDate(ms: number): HTMLElement {
  const date = new Date(ms);
  return makeElement('time', {
    datetime: date.toISOString(),
    title: date.toLocaleString(),
    text: date.toLocaleDateString(),
  });
}

/** The list view's handle for the page around it. */
export interface ListView {
  element: HTMLElement;
  reload: () => Promise<void>;
  /** What the last reload read. */
  read: () => ListRead;
  focusFilter: () => void;
  showPageFromUrl: () => void;
  /** Goes to the top of the list from inside a folder (New folder). */
  showTop: () => void;
  closeMenu: (options?: {restoreFocus?: boolean}) => void;
  /** Puts what the day's checks did in the line above the list. */
  showNotes: (notes: readonly string[]) => void;
}

/** One of the list page's actions (New, Export, Import, Help). */
export interface PageAction {
  text: string;
  title: string;
  run: () => void;
  /** Offered by an empty list too. */
  whenEmpty?: boolean;
}

/**
 * @param action
 * @param className
 * @return The action as a button.
 */
function actionButton(action: PageAction, className = ''): HTMLElement {
  return makeElement('button', {
    type: 'button',
    className,
    title: action.title,
    text: action.text,
    onclick: action.run,
  });
}

/**
 * Builds the list page: view settings, selection bar, table, paginator
 * and the drag-to-reorder logic.
 * @param user
 * @param actions The subnav's actions: an empty list offers some of
 *     them.
 */
export function createListView(
  user: User,
  actions: readonly PageAction[] = [],
): ListView {
  const state = createListState(user);
  const selection = createSelection(state, {slideEnded: renderIfHeld});
  const drag = createRowDrag(state, {
    commit: commitMove,
    carried: id => selection.carried(id),
    drop: (ids, target) => void dropPages(ids, target),
    idle: renderIfHeld,
  });
  /** A redraw held back while a row was dragged or a finger slid. */
  let renderHeld = false;
  const rowMenu = createRowMenu();

  const sortSelect = makeElement(
    'select',
    {
      id: 'pfp-sort',
      className: 'pfp-sort',
      'aria-label': 'Order',
      onchange: () => {
        // The options are SORT_MODES' values.
        state.mode = sortSelect.value as SortMode;
        state.dir = SORT_MODES.find(({value}) => value === state.mode)!.dir;
        rememberOrder(state.mode, state.dir);
        resetPage();
      },
    },
    SORT_MODES.map(({value, label}) =>
      makeElement('option', {value, text: label}),
    ),
  );
  sortSelect.value = state.mode;
  // What the order chip shows; the select lies unseen over it. Set now
  // too, so the chips have their size before the list has loaded.
  const modeLabel = () =>
    SORT_MODES.find(({value}) => value === state.mode)!.label;
  const sortLabel = makeElement('span', {
    className: 'pfp-sort-label',
    text: modeLabel(),
  });
  const dirButton = makeElement(
    'button',
    {
      type: 'button',
      className: 'pfp-sort-dir',
      disabled: state.mode === 'custom',
      onclick: () => {
        state.dir = state.dir === 'asc' ? 'desc' : 'asc';
        rememberOrder(state.mode, state.dir);
        resetPage();
      },
    },
    [makeIcon('up')],
  );
  // Table, cards or small cards (feature G, G-2, G.3): beside the
  // direction, wider than a phone only; a phone keeps its own cards (CSS
  // hides the switch).
  const viewButton = (view: ListLayout, label: string) =>
    makeElement(
      'button',
      {
        type: 'button',
        className: `pfp-view-${view}`,
        title: label,
        'aria-label': label,
        onclick: () => {
          if (state.layout === view) return;
          state.layout = view;
          rememberLayout(view);
          showView();
        },
      },
      [makeIcon(VIEW_ICONS[view])],
    );
  const viewButtons = [
    viewButton('table', 'Show as a table'),
    viewButton('cards', 'Show as cards'),
    viewButton('compact', 'Show as small cards'),
  ];
  const filterInput = makeElement('input', {
    type: 'search',
    id: 'pfp-filter',
    className: 'pfp-filter',
    'aria-label': 'Filter',
    placeholder: 'Filter by title, memo or URL',
    // Danbooru's wording for its own shortcut tooltips.
    title: 'Shortcut is q',
    oninput: () => {
      clearTimeout(filterTimer);
      const apply = () => {
        state.query = filterInput.value;
        resetPage();
      };
      if (state.pages.length <= FILTER_DELAY_FROM) apply();
      else filterTimer = setTimeout(apply, FILTER_DELAY_MS);
    },
  });
  // Feature B: only what the daily checks marked (dimmed, struck
  // through, or an alias waiting for an answer).
  const staleBox = makeElement('input', {
    type: 'checkbox',
    id: 'pfp-stale-only',
    onchange: () => {
      state.staleOnly = staleBox.checked;
      resetPage();
    },
  });
  const staleCount = makeElement('span', {className: 'pfp-stale-count'});
  // Feature C: only the watched pages whose last check found new items.
  const newBox = makeElement('input', {
    type: 'checkbox',
    id: 'pfp-new-only',
    onchange: () => {
      state.newOnly = newBox.checked;
      resetPage();
    },
  });
  const newCount = makeElement('span', {className: 'pfp-new-count'});
  // Feature F (F-10): at the top of the list, only the pages in no folder.
  const unfiledBox = makeElement('input', {
    type: 'checkbox',
    id: 'pfp-unfiled-only',
    onchange: () => {
      state.unfiledOnly = unfiledBox.checked;
      resetPage();
    },
  });
  const unfiledCount = makeElement('span', {className: 'pfp-unfiled-count'});
  /**
   * A filter chip: its checkbox, unseen but in the tab order, then what
   * shows, a tick when on and the count.
   * @param className
   * @param box
   * @param text
   * @param count
   * @param title
   */
  const filterChip = (
    className: string,
    box: HTMLInputElement,
    text: string,
    count: HTMLElement,
    title: string,
  ) =>
    makeElement('label', {className: `pfp-chip-toggle ${className}`, title}, [
      box,
      makeElement('span', {className: 'pfp-view-chip'}, [
        makeIcon('check'),
        text,
        count,
      ]),
    ]);
  let filterTimer: ReturnType<typeof setTimeout> | undefined;
  /**
   * The rows in the order shown, before the filter, kept until the list,
   * the order or the part on view changes: sorting 10,000 pages on every
   * key of the filter was most of its cost (final review R36). One for
   * the part on view and one across folders, so the first key of a
   * filter and clearing it sort nothing again; with no folder the two are
   * the same rows, and share one (final review FR19).
   */
  const sorted: Array<{
    pages: readonly ActiveRecord[];
    folders: ReadonlyMap<string, unknown>;
    key: string;
    list: ListEntry[];
  } | null> = [null, null];
  const sortedEntries = (wanted: boolean): ListEntry[] => {
    const {pages, folders, mode, dir} = state;
    const across = wanted && state.liveFolders.length > 0;
    const key = [mode, dir, state.folderId, state.unfiledOnly].join();
    const slot = Number(across);
    const kept = sorted[slot];
    if (kept?.pages === pages && kept.folders === folders && kept.key === key) {
      return kept.list;
    }
    const list = arrange(across);
    sorted[slot] = {pages, folders, key, list};
    return list;
  };
  /** Pages whose watch is being turned on or off. */
  const watchBusy = new Set<string>();
  /** The last reload, for what waits on the list being redrawn. */
  let reloading: Promise<void> = Promise.resolve();

  // The day's checks: what they moved and what went stale, until put
  // away (final review R42: a toast went before it was read).
  const noticeText = makeElement('span', {className: 'pfp-list-notice-text'});
  const notice = makeElement(
    'div',
    {className: 'pfp-list-notice', role: 'status', hidden: true},
    [
      noticeText,
      makeElement('button', {
        type: 'button',
        className: 'pfp-link-button',
        text: 'Dismiss',
        onclick: () => {
          notice.hidden = true;
        },
      }),
    ],
  );

  function showNotes(notes: readonly string[]) {
    if (!notes.length) return;
    noticeText.textContent = notes.join(' ');
    notice.hidden = false;
  }

  // "Favorite Pages", or in a folder the path to it (F-5): its first
  // part goes back to the top of the list.
  const heading = makeElement('h1', {
    className: 'pfp-page-heading',
    tabindex: -1,
    text: 'Favorite Pages',
  });
  const unfiledChip = filterChip(
    'pfp-unfiled-only',
    unfiledBox,
    'Unfiled',
    unfiledCount,
    'Only the pages in no folder',
  );

  const element = makeElement('div', {className: 'pfp-page'}, [
    heading,
    makeElement('p', {
      className: 'pfp-page-owner',
      text: `Saved by ${user.name}`,
    }),
    // View settings (user request, 2026-12-04): the filter; the order
    // and its direction as chips; then New items and Stale as filter
    // chips. Page actions are in the subnav (Resolved 32), which a phone
    // folds into Danbooru's menu: New is not repeated beside the filter
    // there (user request, 2026-12-04).
    makeElement('div', {className: 'pfp-view-controls'}, [
      makeElement('span', {className: 'pfp-search'}, [
        makeIcon('search'),
        filterInput,
      ]),
      makeElement('div', {className: 'pfp-sort-row'}, [
        makeElement('span', {className: 'pfp-sort-chip'}, [
          sortSelect,
          makeElement('span', {className: 'pfp-view-chip'}, [
            makeIcon('sort'),
            sortLabel,
            makeIcon('chevron'),
          ]),
        ]),
        dirButton,
        makeElement(
          'span',
          {className: 'pfp-view-switch', role: 'group', 'aria-label': 'View'},
          viewButtons,
        ),
      ]),
      makeElement(
        'div',
        {
          className: 'pfp-status-filters',
          role: 'group',
          'aria-label': 'Status',
        },
        [
          // Not "New": that is the subnav's, which adds a page (user
          // decision, 2026-12-04).
          filterChip(
            'pfp-new-only',
            newBox,
            'New items',
            newCount,
            'Only the pages marked NEW',
          ),
          filterChip(
            'pfp-stale-only',
            staleBox,
            'Stale',
            staleCount,
            'Only the pages that need a look',
          ),
          unfiledChip,
        ],
      ),
    ]),
    notice,
    selection.summary,
    selection.banner,
    state.content,
    drag.status,
  ]);
  selection.followTickKeys(element);

  /** Back to the first page after the sort or filter changed. */
  function resetPage() {
    state.pageNumber = 1;
    history.replaceState(history.state, '', listPageHref(1));
    render();
  }

  /**
   * A paginator click: one history step per page, like Danbooru's own
   * page links, and back to the top as a page load would be.
   * @param n
   */
  function goToPage(n: number) {
    state.pageNumber = n;
    history.pushState(null, '', listPageHref(n));
    render();
    window.scrollTo(0, 0);
  }

  /**
   * Into a folder, or back to the top of the list (F-5): a history step,
   * as a page of Danbooru's own, at its first list page, with the filter
   * and the filter chips cleared; the order stays.
   * @param folderId null for the top of the list.
   */
  function goToFolder(folderId: string | null) {
    showFolder(folderId, 1);
    history.pushState(null, '', folderHref(folderId));
    renderWhenFree();
    window.scrollTo(0, 0);
    // Where the keyboard and a screen reader start again.
    heading.focus({preventScroll: true});
  }

  /**
   * @param folderId
   * @param pageNumber
   */
  function showFolder(folderId: string | null, pageNumber: number) {
    state.folderId = folderId;
    state.pageNumber = pageNumber;
    clearTimeout(filterTimer);
    filterInput.value = '';
    state.query = '';
    for (const box of [staleBox, newBox, unfiledBox]) box.checked = false;
    state.staleOnly = false;
    state.newOnly = false;
    state.unfiledOnly = false;
  }

  function showPageFromUrl() {
    const next = pageNumberFromUrl();
    const folderId = folderFromUrl();
    if (folderId !== state.folderId) {
      showFolder(folderId, next);
      renderWhenFree();
      return;
    }
    // Back from the phone drawer's own history entry (Resolved 46) keeps
    // the address, and the list as it is.
    if (next === state.pageNumber) return;
    state.pageNumber = next;
    renderWhenFree();
  }

  /** The q key: straight to typing a filter, caret at the end. */
  function focusFilter() {
    filterInput.focus();
    const end = filterInput.value.length;
    filterInput.setSelectionRange(end, end);
  }

  function reload(): Promise<void> {
    reloading = load();
    return reloading;
  }

  async function load() {
    try {
      const [pages, folders, states, artistNames, recent] = await Promise.all([
        listPages(user.id),
        listAllFolders(user.id),
        // The list is still worth showing without them.
        listPageStates(user.id).catch(err => {
          console.warn(LOG_PREFIX, 'page states unavailable', err);
          return new Map<string, PageState>();
        }),
        cachedArtistNames(user.id),
        // A drag's strip takes the list's order without them.
        readRecentFolders(user.id).catch(err => {
          console.warn(LOG_PREFIX, 'recent folders unavailable', err);
          return [];
        }),
      ]);
      state.pages = pages;
      state.folders = byId(folders);
      state.liveFolders = folders.filter(isActiveFolder);
      const resolve = folderResolver(state.folders);
      state.pageFolders = new Map(
        pages.map(page => [page.id, resolve(page.folderId)]),
      );
      state.statuses = new Map(
        [...states].map(([id, pageState]) => [id, describeStatus(pageState)]),
      );
      state.pageStates = states;
      state.unchecked = new Set(splitWatched(pages).over.map(page => page.id));
      state.artistNames = artistNames;
      state.recentFolders = recent;
    } catch (err) {
      console.error(LOG_PREFIX, err);
      state.content.replaceChildren(
        makeElement('p', {
          className: 'pfp-page-message',
          text: describeError(err),
        }),
      );
      return;
    }
    state.loaded = true;
    renderWhenFree();
  }

  /**
   * Redraws now, or once the drag or the slide under way ends: rows
   * replaced under a pointer lose it (Firefox for Android), and a drag
   * measured them.
   */
  function renderWhenFree() {
    if (drag.isMoving() || selection.isSliding()) {
      renderHeld = true;
      return;
    }
    render();
  }

  /** The redraw held back, once nothing holds it (a move commits first). */
  function renderIfHeld() {
    if (renderHeld && !state.committing) renderWhenFree();
  }

  /**
   * The rows of the part on view in the order picked, before the filter
   * (F-5): in a folder its pages; at the top the folders and the pages in
   * no folder, one custom order or the folders first in any other, as a
   * file manager lists them; across folders (a filter at the top) every
   * page, or with Unfiled the pages in no folder.
   * @param across
   */
  function arrange(across: boolean): ListEntry[] {
    const {mode, dir} = state;
    if (state.folderId !== null) return sortPages(layerPages(state), mode, dir);
    if (across || state.unfiledOnly) {
      const pages = state.unfiledOnly ? layerPages(state) : state.pages;
      return mode === 'custom'
        ? listOrder(pages, state.folders)
        : sortPages(pages, mode, dir);
    }
    if (mode === 'custom') return layerOrder(state);
    return [
      ...sortFolders(state.liveFolders, mode, dir),
      ...sortPages(layerPages(state), mode, dir),
    ];
  }

  /**
   * The heading: "Favorite Pages", or in a folder the path to it, whose
   * first part goes back to the top (F-5). The tab says where it is too.
   * @param folder
   */
  function showHeading(folder: ActiveFolder | undefined) {
    document.title = folder
      ? `${folder.name} | Favorite Pages | Danbooru`
      : 'Favorite Pages | Danbooru';
    if (!folder) {
      heading.replaceChildren('Favorite Pages');
      return;
    }
    const first = Array.from(folder.name)[0] ?? '';
    heading.replaceChildren(
      makeElement('a', {
        className: 'pfp-path-top',
        href: folderHref(null),
        text: 'Favorite Pages',
        onclick: (event: MouseEvent) => followInPage(event, null),
      }),
      makeElement('span', {
        className: 'pfp-path-separator',
        'aria-hidden': 'true',
        text: '›',
      }),
      // Read as "Favorite Pages, folder Art" (final review FR25: the
      // heading's name ran the two together).
      makeElement('span', {className: 'pfp-live', text: ', folder '}),
      makeElement('span', {className: 'pfp-path-folder', dir: 'auto'}, [
        // The icon keeps to the name's first character, so it never ends a
        // line alone; the rest of the name breaks as text does, a name in
        // a script without spaces too.
        makeElement('span', {className: 'pfp-path-lead'}, [
          makeIcon('folder'),
          first,
        ]),
        folder.name.slice(first.length),
      ]),
    );
  }

  /**
   * A plain click on a link to a folder or to the top shows it in this
   * page; one that opens a tab or a window is left to the browser.
   * @param event
   * @param folderId
   */
  function followInPage(event: MouseEvent, folderId: string | null) {
    if (
      event.button !== 0 ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey ||
      event.altKey
    ) {
      return;
    }
    event.preventDefault();
    goToFolder(folderId);
  }

  /**
   * @param query What is typed in the filter.
   * @return The live folders whose names hold it, letter case aside, in
   *     the order picked.
   */
  function foldersNamed(query: string): ActiveFolder[] {
    const needle = query.trim().toLowerCase();
    return sortFolders(state.liveFolders, state.mode, state.dir).filter(
      folder => folder.name.toLowerCase().includes(needle),
    );
  }

  /**
   * @param pages
   * @param what
   * @return The count of the pages that pass, in English digits.
   */
  function countWhere(
    pages: readonly ActiveRecord[],
    what: (page: ActiveRecord) => boolean,
  ): string {
    return pages.filter(what).length.toLocaleString('en');
  }

  /**
   * The count line: "saved pages", as everywhere; the paginator's are
   * "list pages" (final review R51). At the top it names the folders too,
   * and a filter there says it looked in all of them (F-5); in a folder
   * the heading names it, which a long name would only repeat here.
   * @param folder The folder on view.
   * @param matches
   */
  function countText(
    folder: ActiveFolder | undefined,
    matches: readonly ListEntry[],
  ): string {
    const found = matches.filter(entry => !isFolderEntry(entry)).length;
    const of = (all: number) =>
      found === all
        ? countOf(all, 'saved page')
        : `${found.toLocaleString('en')} of ${countOf(all, 'saved page')}`;
    if (folder) return of(layerPages(state).length);
    const folders = state.liveFolders.length;
    if (state.query.trim() || state.staleOnly || state.newOnly) {
      const where = !folders
        ? ''
        : state.unfiledOnly
          ? ', in no folder'
          : ', in all folders';
      const named = matches.length - found;
      return (
        (named ? `${countOf(named, 'folder')}, ` : '') +
        of(state.pages.length) +
        where
      );
    }
    if (state.unfiledOnly) return `${of(state.pages.length)}, in no folder`;
    return folders
      ? `${countOf(folders, 'folder')}, ${countOf(found, 'saved page')}`
      : of(state.pages.length);
  }

  function render() {
    renderHeld = false;
    // The rows it belongs to are about to be replaced. A keyboard user
    // in it (a memo read while the list reloads behind) is handed back
    // to its button on the new row (G.3 review).
    const opener = rowMenu.focusedOpener();
    rowMenu.close();
    const openerId = opener?.closest<HTMLElement>('tr.pfp-row')?.dataset.id;
    if (openerId) {
      void refocusRow(
        openerId,
        -1,
        opener.classList.contains('pfp-memo-toggle')
          ? '.pfp-memo-toggle'
          : '.pfp-row-menu-button',
      );
    }
    // A folder gone meanwhile (removed here or elsewhere): the one a sync
    // merged it into, or the top of the list.
    if (state.loaded && state.folderId !== null && !currentFolder(state)) {
      const live = resolveFolder(state.folders, state.folderId);
      state.folderId = live;
      state.pageNumber = 1;
      history.replaceState(history.state, '', folderHref(live));
      if (live === null) showToast('That folder is not there any more.');
    }
    // The last folder gone (removed here or elsewhere): the Unfiled chip
    // hides, so its filter goes with it (final review FR26).
    if (state.loaded && state.unfiledOnly && !state.liveFolders.length) {
      state.unfiledOnly = false;
      unfiledBox.checked = false;
    }
    const folder = currentFolder(state);
    showHeading(folder);
    const draggable = canMoveRows(state);
    const isStale = (page: ActiveRecord) => statusOf(state, page.id).stale;
    const isNew = (page: ActiveRecord) => hasNews(state, page);
    // At the top, a filter looks in every folder (F-5).
    const filtering = Boolean(
      state.query.trim() || state.staleOnly || state.newOnly,
    );
    const across = state.folderId === null && filtering;
    const arranged = sortedEntries(across);
    // A filter of text alone at the top finds folders by name too, before
    // the pages, as the panel's does (final review FR10, user decision
    // 2026-12-05); not with a chip on, which only pages answer.
    const named =
      across &&
      state.query.trim() &&
      !state.staleOnly &&
      !state.newOnly &&
      !state.unfiledOnly
        ? foldersNamed(state.query)
        : [];
    const matches: ListEntry[] = filtering
      ? [
          ...named,
          ...filterPages(
            arranged.filter(entry => !isFolderEntry(entry)) as ActiveRecord[],
            state.query,
          ).filter(
            page =>
              (!state.staleOnly || isStale(page)) &&
              (!state.newOnly || isNew(page)),
          ),
        ]
      : arranged;
    // The chips count what they would show from here.
    const scope = folder ? layerPages(state) : state.pages;
    staleCount.textContent = countWhere(scope, isStale);
    newCount.textContent = countWhere(scope, isNew);
    // Only at the top, and only once there are folders (F-10).
    unfiledChip.hidden = folder !== undefined || !state.liveFolders.length;
    unfiledCount.textContent = countWhere(
      state.pages,
      page => folderOfPage(state, page) === null,
    );
    const size = pageSize();
    const lastPage = Math.max(1, Math.ceil(matches.length / size));
    // Past the end (an old address, or rows removed meanwhile): show the
    // last page. Only once loaded, or the empty first render would lose
    // the page asked for.
    if (state.loaded && state.pageNumber > lastPage) {
      state.pageNumber = lastPage;
      history.replaceState(history.state, '', listPageHref(state.pageNumber));
    }
    const offset = (state.pageNumber - 1) * size;
    const shown = matches.slice(offset, offset + size);
    sortLabel.textContent = modeLabel();
    dirButton.disabled = state.mode === 'custom';
    dirButton.classList.toggle('pfp-sort-desc', state.dir === 'desc');
    dirButton.setAttribute(
      'aria-label',
      state.dir === 'asc' ? 'Ascending order' : 'Descending order',
    );
    const ids = (entries: readonly ListEntry[]) => entries.map(({id}) => id);
    selection.setMatches(countText(folder, matches), ids(matches), ids(shown));

    if (!shown.length) {
      const empty = !state.pages.length && !state.liveFolders.length;
      const offered = empty ? actions.filter(action => action.whenEmpty) : [];
      state.content.replaceChildren(
        makeElement('p', {
          className: 'pfp-page-message',
          text: empty
            ? emptyListMessage()
            : filtering || state.unfiledOnly
              ? 'No pages match the filter.'
              : 'No pages in this folder yet.',
        }),
        // Something to do from here (final review R43).
        ...(offered.length
          ? [
              makeElement(
                'p',
                {className: 'pfp-empty-actions'},
                offered.map((action, i) =>
                  actionButton(action, i === 0 ? 'button-primary' : ''),
                ),
              ),
            ]
          : []),
      );
      selection.sync();
      return;
    }
    const tallies = shown.some(isFolderEntry)
      ? folderTallies()
      : new Map<string, FolderTally>();
    const tbody = makeElement(
      'tbody',
      {},
      shown.map(entry =>
        isFolderEntry(entry)
          ? makeFolderRow(
              entry,
              draggable,
              tallies.get(entry.id) ?? {pages: 0, fresh: 0, stale: 0},
            )
          : makeRow(entry, draggable, across),
      ),
    );
    const tableClass = draggable
      ? 'pfp-table pfp-table-draggable'
      : 'pfp-table';
    state.content.replaceChildren(
      makeElement(
        'table',
        {
          className: `striped ${tableClass}`,
        },
        [
          makeElement('thead', {}, [
            makeElement('tr', {}, [
              makeElement('th', {
                className: 'pfp-col-select',
                'aria-label': 'Select',
              }),
              makeElement('th', {className: 'pfp-col-title', text: 'Title'}),
              makeElement('th', {
                className: 'pfp-col-pin',
                'aria-label': 'Pinned',
              }),
              makeElement('th', {
                className: 'pfp-col-watch',
                'aria-label': 'Watched',
              }),
              makeElement('th', {className: 'pfp-col-type', text: 'Type'}),
              makeElement('th', {className: 'pfp-col-memo', text: 'Memo'}),
              makeElement('th', {className: 'pfp-col-added', text: 'Added'}),
              makeElement('th', {
                className: 'pfp-col-actions',
                'aria-label': 'Actions',
              }),
              // The handle ends the row, as on the phone (Resolved 50).
              draggable
                ? makeElement('th', {
                    className: 'pfp-col-handle',
                    'aria-label': 'Reorder',
                  })
                : null,
            ]),
          ]),
          tbody,
        ],
      ),
      makePager(state.pageNumber, lastPage, {
        goTo: goToPage,
        jump: n => {
          if (n !== state.pageNumber) goToPage(n);
        },
      }),
    );
    selection.sync();
    fitTypeChips();
  }

  /**
   * A small card's type chip that does not fit shows its first four
   * letters and an ellipsis, "comm…" (user decision, 2026-12-06: the
   * browser's ellipsis cut it anywhere, "com…"). The whole name stays in
   * its tooltip and, unseen, for a screen reader. Reads every chip before
   * it writes any, so the page is laid out once.
   */
  function fitTypeChips() {
    const chips = [
      ...element.querySelectorAll<HTMLElement>('.pfp-col-type .pfp-chip'),
    ];
    for (const chip of chips) {
      const name = chip.dataset.name;
      if (name === undefined) continue;
      chip.replaceChildren(name);
      chip.removeAttribute('title');
      delete chip.dataset.name;
    }
    if (state.layout !== 'compact') return;
    const cut = chips.filter(
      chip =>
        (chip.textContent ?? '').length > TYPE_CHIP_SHORT &&
        chip.scrollWidth > chip.clientWidth,
    );
    for (const chip of cut) {
      const name = chip.textContent ?? '';
      chip.dataset.name = name;
      chip.title = name;
      chip.replaceChildren(
        makeElement('span', {
          'aria-hidden': 'true',
          text: `${name.slice(0, TYPE_CHIP_SHORT)}…`,
        }),
        makeElement('span', {className: 'pfp-chip-name', text: name}),
      );
    }
  }
  // The cards' width changes with the window: chips fit again. Only a
  // change of width counts (rows coming and going change the height).
  let fittedWidth = -1;
  if (typeof ResizeObserver === 'function') {
    new ResizeObserver(() => {
      if (element.clientWidth === fittedWidth) return;
      fittedWidth = element.clientWidth;
      fitTypeChips();
    }).observe(element);
  }

  /**
   * @param page
   * @param draggable
   * @param across Listed with pages of other folders: its folder's name
   *     goes before its address (F-5).
   */
  function makeRow(
    page: ActiveRecord,
    draggable: boolean,
    across: boolean,
  ): HTMLElement {
    const folderId = across ? folderOfPage(state, page) : null;
    const folder =
      folderId === null
        ? undefined
        : state.liveFolders.find(each => each.id === folderId);
    const status = statusOf(state, page.id);
    const row = makeElement('tr', {
      className: [
        'pfp-row',
        isPinned(page) ? 'pfp-row-pinned' : '',
        status.dim ? 'pfp-row-dim' : '',
        status.strike ? 'pfp-row-strike' : '',
      ]
        .filter(Boolean)
        .join(' '),
      'data-id': page.id,
      // Firefox on Android hands a tap on empty space to a button a few
      // millimetres away, which opened ⋯ from a tap beside it. With a
      // click listener of its own the row counts as tappable, so a tap
      // on its empty part stays there and does nothing. The same
      // listener ticks the row on a Ctrl, ⌘ or Shift click.
      onmousedown: (event: MouseEvent) => selection.holdRowPress(event),
      onclick: (event: MouseEvent) => selection.pressRow(event, page.id),
    });
    const handle = draggable ? drag.makeHandle(row, page.title) : null;
    row.append(
      makeElement('td', {className: 'pfp-col-select'}, [
        selection.makeTick(page),
      ]),
      makeElement('td', {className: 'pfp-col-title'}, [
        makeElement('a', {
          href: openableUrl(page.url),
          title: page.title,
          text: page.title,
        }),
        makeStatusChips(
          status,
          button => rowMenu.toggle(button, () => aliasActions(page, true)),
          watchChips(page),
        ),
        makeElement('span', {className: 'pfp-row-url'}, [
          folder
            ? makeElement(
                'a',
                {
                  className: 'pfp-row-folder',
                  dir: 'auto',
                  href: folderHref(folder.id),
                  title: `In the folder ${folder.name}`,
                  onclick: (event: MouseEvent) =>
                    followInPage(event, folder.id),
                },
                [makeIcon('folder'), folder.name],
              )
            : null,
          toSitePath(page.url),
        ]),
      ]),
      // The pin, ahead of the type: filled when pinned, a faint
      // outline offering it otherwise (Resolved 52).
      makeElement('td', {className: 'pfp-col-pin'}, [
        makeElement(
          'button',
          {
            type: 'button',
            className: 'pfp-icon-button pfp-pin',
            title: isPinned(page) ? 'Unpin' : 'Pin to top',
            'aria-label': isPinned(page)
              ? `Unpin "${page.title}"`
              : `Pin "${page.title}" to top`,
            'aria-pressed': String(isPinned(page)),
            onclick: () => togglePin(page),
          },
          [makeIcon('pin')],
        ),
      ]),
      // Feature C: the bell, beside the pin and apart from it.
      makeElement('td', {className: 'pfp-col-watch'}, [makeWatchButton(page)]),
      makeElement('td', {className: 'pfp-col-type'}, [
        // Computed, not stored: records saved under older type rules
        // still show the current type (Resolved 24).
        // Its colour follows the type (G.3).
        makeElement('span', {
          className: 'pfp-chip',
          'data-type': classify(page.url),
          text: classify(page.url),
        }),
        // A phone's: the memo column gives way to this, which unfolds
        // the whole memo under the title (Resolved 43). Tooltips do not
        // reach a touch screen. Small cards' (G.3): it opens the memo's
        // popover, with Edit and Remove.
        page.memo
          ? makeElement(
              'button',
              {
                type: 'button',
                className: 'pfp-memo-toggle',
                title: 'Memo',
                'aria-label': `Memo of "${page.title}"`,
                'aria-haspopup': memoPopsUp() ? 'dialog' : null,
                'aria-expanded': 'false',
                onclick: (event: Event) => {
                  if (memoPopsUp()) {
                    rowMenu.toggleMemo(event.currentTarget as HTMLElement, () =>
                      memoView(page.id),
                    );
                    return;
                  }
                  const open = row.classList.toggle('pfp-memo-open');
                  (event.currentTarget as HTMLElement).setAttribute(
                    'aria-expanded',
                    String(open),
                  );
                },
              },
              [makeIcon('memo'), 'Memo'],
            )
          : null,
      ]),
      makeElement('td', {className: 'pfp-col-memo'}, [
        // The line clamp has to sit on an inner element: table cells
        // ignore it. The tooltip shows a clamped memo in full.
        makeElement('span', {
          className: 'pfp-memo-text',
          title: page.memo || null,
          text: page.memo,
        }),
      ]),
      makeElement('td', {className: 'pfp-col-added'}, [
        makeDate(page.createdAt),
      ]),
      makeElement('td', {className: 'pfp-col-actions'}, [
        makeElement(
          'button',
          {
            type: 'button',
            className: 'pfp-icon-button pfp-edit',
            title: 'Edit',
            'aria-label': `Edit "${page.title}"`,
            onclick: () => openSaveDialog({url: page.url, editable: true}),
          },
          [makeIcon('edit')],
        ),
        makeElement(
          'button',
          {
            type: 'button',
            className: 'pfp-icon-button pfp-remove',
            title: 'Remove',
            'aria-label': `Remove "${page.title}"`,
            onclick: () => removePage(page),
          },
          [makeIcon('remove')],
        ),
        // Move to folder… (F-11: whatever the order and the filter), the
        // moves to other list pages alongside the drag handle, and on a
        // phone Edit and Remove, while ✎ ✕ are hidden (Resolved 43).
        makeElement(
          'button',
          {
            type: 'button',
            className: 'pfp-icon-button pfp-row-menu-button',
            title: 'More actions',
            'aria-label': `More actions for "${page.title}"`,
            'aria-haspopup': 'menu',
            'aria-expanded': 'false',
            onclick: (event: Event) =>
              rowMenu.toggle(event.currentTarget as HTMLElement, () =>
                menuActions(page.id),
              ),
          },
          [makeIcon('more')],
        ),
      ]),
      // Last on desktops too (Resolved 50); the phone grid places it
      // by name.
      draggable
        ? makeElement('td', {className: 'pfp-col-handle'}, [handle])
        : '',
    );
    return row;
  }

  /**
   * What each folder's row counts, in one pass over the pages (final
   * review FR3: three passes a row took 62 ms for 100 rows).
   * @return By folder id; a folder with no page in it is left out.
   */
  function folderTallies(): Map<string, FolderTally> {
    const tallies = new Map<string, FolderTally>();
    for (const page of state.pages) {
      const id = folderOfPage(state, page);
      if (id === null) continue;
      let tally = tallies.get(id);
      if (!tally) {
        tally = {pages: 0, fresh: 0, stale: 0};
        tallies.set(id, tally);
      }
      tally.pages++;
      if (hasNews(state, page)) tally.fresh++;
      if (statusOf(state, page.id).stale) tally.stale++;
    }
    return tallies;
  }

  /**
   * @param id A folder's.
   * @return How many of the list's pages are in it, as it is read now
   *     (its row's count may be older).
   */
  function pagesIn(id: string): number {
    let pages = 0;
    for (const page of state.pages) {
      if (folderOfPage(state, page) === id) pages++;
    }
    return pages;
  }

  /**
   * A folder's row at the top of the list (F-5): its name, which opens
   * it, how many pages it holds and how many of them show NEW or need a
   * look; its pin, its type and when it was made. Its tick selects it for
   * Export selected… and Remove selected, which take the pages in it
   * (user request, 2026-12-05; F-16 had none).
   * @param folder
   * @param draggable
   * @param tally Its pages, as folderTallies counts them.
   */
  function makeFolderRow(
    folder: ActiveFolder,
    draggable: boolean,
    {pages, fresh, stale}: FolderTally,
  ) {
    const row = makeElement('tr', {
      className: [
        'pfp-row',
        FOLDER_ROW,
        isPinned(folder) ? 'pfp-row-pinned' : '',
      ]
        .filter(Boolean)
        .join(' '),
      'data-id': folder.id,
      // As a page's row (Firefox on Android's retargeted taps, a Ctrl,
      // ⌘ or Shift click).
      onmousedown: (event: MouseEvent) => selection.holdRowPress(event),
      onclick: (event: MouseEvent) => selection.pressRow(event, folder.id),
    });
    const counts = [
      countOf(pages, 'page'),
      fresh
        ? makeElement('span', {
            className: 'pfp-status pfp-status-new',
            title: `${countOf(fresh, 'page')} in it marked NEW`,
            text: `${fresh.toLocaleString('en')} NEW`,
          })
        : null,
      stale
        ? makeElement('span', {
            className: 'pfp-status pfp-folder-stale',
            title: `${countOf(stale, 'page')} in it that need a look`,
            text: `${stale.toLocaleString('en')} stale`,
          })
        : null,
    ];
    row.append(
      makeElement('td', {className: 'pfp-col-select'}, [
        selection.makeTick(folder),
      ]),
      makeElement('td', {className: 'pfp-col-title'}, [
        makeElement(
          'a',
          {
            className: 'pfp-folder-link',
            href: folderHref(folder.id),
            title: folder.name,
            onclick: (event: MouseEvent) => followInPage(event, folder.id),
          },
          [
            makeIcon('folder'),
            // Its own direction: a right-to-left name is cut at its end,
            // not its start (final review FR29).
            makeElement('span', {dir: 'auto', text: folder.name}),
          ],
        ),
        makeElement('span', {className: 'pfp-folder-count'}, counts),
      ]),
      makeElement('td', {className: 'pfp-col-pin'}, [
        makeElement(
          'button',
          {
            type: 'button',
            className: 'pfp-icon-button pfp-pin',
            title: isPinned(folder) ? 'Unpin' : 'Pin to top',
            'aria-label': isPinned(folder)
              ? `Unpin the folder "${folder.name}"`
              : `Pin the folder "${folder.name}" to top`,
            'aria-pressed': String(isPinned(folder)),
            onclick: () => togglePin(folder),
          },
          [makeIcon('pin')],
        ),
      ]),
      makeElement('td', {className: 'pfp-col-watch'}),
      makeElement('td', {className: 'pfp-col-type'}, [
        makeElement('span', {className: 'pfp-chip', text: 'folder'}),
      ]),
      makeElement('td', {className: 'pfp-col-memo'}),
      makeElement('td', {className: 'pfp-col-added'}, [
        makeDate(folder.createdAt),
      ]),
      makeElement('td', {className: 'pfp-col-actions'}, [
        makeElement(
          'button',
          {
            type: 'button',
            className: 'pfp-icon-button pfp-edit',
            title: 'Rename',
            'aria-label': `Rename the folder "${folder.name}"`,
            onclick: () => {
              const place = rowPlace(folder.id);
              void renameFolderAsked(user.id, folder).then(() =>
                refocusRow(folder.id, place, '.pfp-edit'),
              );
            },
          },
          [makeIcon('edit')],
        ),
        makeElement(
          'button',
          {
            type: 'button',
            className: 'pfp-icon-button pfp-remove',
            title: 'Remove',
            'aria-label': `Remove the folder "${folder.name}"`,
            onclick: () =>
              void removeFolderAsked(user.id, folder, pagesIn(folder.id)),
          },
          [makeIcon('remove')],
        ),
        // As a page's: the moves, and on a phone Rename and Remove.
        makeElement(
          'button',
          {
            type: 'button',
            className: draggable
              ? 'pfp-icon-button pfp-row-menu-button'
              : 'pfp-icon-button pfp-row-menu-button pfp-phone-only',
            title: 'More actions',
            'aria-label': `More actions for the folder "${folder.name}"`,
            'aria-haspopup': 'menu',
            'aria-expanded': 'false',
            onclick: (event: Event) =>
              rowMenu.toggle(event.currentTarget as HTMLElement, () =>
                folderMenuActions(folder.id),
              ),
          },
          [makeIcon('more')],
        ),
      ]),
      draggable
        ? makeElement('td', {className: 'pfp-col-handle'}, [
            drag.makeHandle(row, folder.name),
          ])
        : '',
    );
    return row;
  }

  /**
   * The pin button: pins or unpins, then the list re-reads, so the row
   * moves to where the pinned entries and the rest meet (Resolved 52).
   * @param entry A page, or a folder at the top of the list (F-5).
   */
  async function togglePin(entry: ListEntry): Promise<void> {
    if (drag.isMoving() || state.committing) return;
    const pinned = !isPinned(entry);
    try {
      if (isFolderEntry(entry)) {
        await setFolderPinned(user.id, entry.id, pinned);
      } else {
        await setPagePinned(user.id, entry.id, pinned);
      }
      showToast(pinned ? 'Pinned to the top.' : 'Unpinned.');
    } catch (err) {
      console.error(LOG_PREFIX, err);
      showToast(describeError(err), {error: true});
    }
    // Nothing else on the page shows the pin, so only the list re-reads.
    await reload();
    // The row was redrawn: keep the keyboard on its pin.
    const row = tableRows(state).find(
      candidate => candidate.dataset.id === entry.id,
    );
    const pinButton = row && row.querySelector<HTMLElement>('.pfp-pin');
    if (pinButton && document.activeElement === document.body) {
      pinButton.focus({preventScroll: true});
    }
  }

  /**
   * A watched page's labels: NEW, a link to only its new items, while its
   * last check found some; "Not checked" past the first WATCH_LIMIT. A
   * saved forum topic's: NEW while Danbooru has it as unread (its title
   * opens it).
   * @param page
   */
  function watchChips(page: ActiveRecord): HTMLElement[] {
    if (!isWatched(page)) {
      return hasNews(state, page) ? [makeNewChip(watchedNoun(page.url))] : [];
    }
    const chips: HTMLElement[] = [];
    if (hasNews(state, page)) {
      const href = newItemsHref(
        page.url,
        state.pageStates.get(page.id)?.watch,
        state.artistNames,
      );
      chips.push(
        makeNewChip(
          watchedNoun(page.url),
          href,
          href ? followNewItems(user, page) : undefined,
        ),
      );
    }
    if (state.unchecked.has(page.id)) {
      chips.push(makeUncheckedChip(WATCH_LIMIT));
    }
    return chips;
  }

  /**
   * The bell of a page that can be watched (feature C), filled while it
   * is. A page that could be watched at another address (another order,
   * no random pick…) gets a faint one that says what to change; any other
   * gets none (`isLastingProblem`).
   * @param page
   */
  function makeWatchButton(page: ActiveRecord): HTMLElement | null {
    const problem = watchProblem(page.url);
    const on = isWatched(page);
    // A watch kept from before a rule, or brought by another device's
    // version, at an address that cannot be watched now: never checked,
    // it still takes one of the WATCH_LIMIT places, so its bell turns it
    // off (pre-release check P10).
    const blocked = problem !== null && !on;
    if (blocked && isLastingProblem(problem)) return null;
    const noun = watchedNoun(page.url);
    const busy = watchBusy.has(page.id);
    return makeElement(
      'button',
      {
        type: 'button',
        className: 'pfp-icon-button pfp-watch',
        title: blocked
          ? `Cannot be watched: ${problem}`
          : problem
            ? `Watched, but never checked: ${problem} Click to stop ` +
              'watching it.'
            : on
              ? state.unchecked.has(page.id)
                ? `Watched for new ${noun}, but not checked: more than ` +
                  `${WATCH_LIMIT} pages are watched`
                : `Watching for new ${noun}`
              : `Watch for new ${noun}`,
        'aria-label': blocked
          ? `Cannot watch "${page.title}": ${problem}`
          : `Watch "${page.title}" for new ${noun}`,
        'aria-pressed': blocked ? null : String(on),
        'aria-disabled': blocked ? 'true' : null,
        'aria-busy': busy ? 'true' : null,
        onclick: () => {
          if (blocked) {
            showToast(problem);
          } else {
            void toggleRowWatch(page);
          }
        },
      },
      [makeIcon('bell')],
    );
  }

  /**
   * The bell: watching on (which asks Danbooru) or off. The keyboard
   * stays on the row's bell once the list is redrawn.
   * @param page
   */
  async function toggleRowWatch(page: ActiveRecord): Promise<void> {
    if (watchBusy.has(page.id)) return;
    watchBusy.add(page.id);
    for (const row of tableRows(state)) {
      if (row.dataset.id === page.id) {
        row.querySelector('.pfp-watch')?.setAttribute('aria-busy', 'true');
      }
    }
    try {
      // Re-reads the list, with every other view of it.
      await toggleWatch(user, page);
    } finally {
      watchBusy.delete(page.id);
    }
    await reloading;
    const row = tableRows(state).find(
      candidate => candidate.dataset.id === page.id,
    );
    const bell = row && row.querySelector<HTMLElement>('.pfp-watch');
    if (bell && document.activeElement === document.body) {
      bell.focus({preventScroll: true});
    }
  }

  async function removePage(page: ActiveRecord): Promise<void> {
    await removeSavedPage(user.id, page);
  }

  /**
   * Saves a move on the list as it is now, then re-reads the list (also
   * when nothing was saved, which puts the rows back where the stored
   * order has them). A row stays within its part, pinned or not
   * (Resolved 52). The move names its page and where it goes by id: a
   * list read again meanwhile moves that page or none (final review R19).
   * @param request
   * @return Whether the move was saved.
   */
  async function commitMove(request: MoveRequest): Promise<boolean> {
    state.committing = true;
    let saved = true;
    try {
      // In the part on view: a folder, or the top of the list (F-5).
      const place = placeMove(layerOrder(state), request);
      if (place) {
        await movePage(user.id, place.group, place.from, place.to);
      } else {
        saved = false;
        showToast('The list changed meanwhile, so the page was not moved.');
      }
    } catch (err) {
      saved = false;
      console.error(LOG_PREFIX, err);
      showToast(describeError(err), {error: true});
    }
    try {
      await reload();
    } finally {
      state.committing = false;
    }
    return saved;
  }

  /**
   * Pages dropped on a folder, a chip of the strip or the path's top
   * (F.5d): they move there, the toast says so with Undo, and the list is
   * read again, which also brings back rows a failed move hid. Several
   * pages are the selection's, which a move clears (as Move to folder…
   * does). Other folder… asks where first.
   * @param ids
   * @param target
   */
  async function dropPages(ids: string[], target: DropTarget) {
    if (state.committing) {
      // Another move is being saved: the hidden rows come back.
      void reload();
      return;
    }
    const several = ids.length > 1;
    if ('other' in target) {
      const page = state.pages.find(each => each.id === ids[0]);
      const moved = await moveToFolder({
        userId: user.id,
        ids,
        folders: [...state.folders.values()],
        // They are all in the part on view.
        from: state.folderId,
        what: !several && page ? page.title : countOf(ids.length, 'saved page'),
      });
      if (moved && several) selection.clear();
      return;
    }
    state.committing = true;
    try {
      const moved = await movePagesShown(user.id, ids, target.folder);
      if (moved && several) selection.clear();
      // A move told every view (notifyPagesChanged): this one is reading.
      await (moved ? reloading : reload());
    } finally {
      state.committing = false;
    }
  }

  /**
   * The actions of a row's ⋯ menu; none while a move is under way.
   * Previous / next page put the row on the last / first place of that
   * page, pushing that page's row there into this one; top and bottom
   * are the ends of the whole list. The view stays on this page. The
   * phone layout hides the row's ✎ ✕, so Edit and Remove lead the menu
   * there (Resolved 43).
   * @param id The row's page id.
   */
  function menuActions(id: string): Array<RowAction | null> {
    if (drag.isMoving() || state.committing) return [];
    const page = state.pages.find(candidate => candidate.id === id);
    if (!page) return [];
    // Closing first hands the focus back to ⋯, where the dialog (or the
    // confirm) returns it.
    const rowActions = buttonsInMenu()
      ? [
          {
            label: 'Edit',
            enabled: true,
            run: () => {
              rowMenu.close({restoreFocus: true});
              void openSaveDialog({url: page.url, editable: true});
            },
          },
          {
            label: 'Remove',
            enabled: true,
            run: () => {
              rowMenu.close({restoreFocus: true});
              void removePage(page);
            },
          },
        ]
      : [];
    const folderAction: RowAction = {
      label: 'Move to folder…',
      enabled: true,
      run: () => {
        const place = rowPlace(page.id);
        rowMenu.close({restoreFocus: true});
        void moveToFolder({
          userId: user.id,
          ids: [page.id],
          folders: [...state.folders.values()],
          from: folderOfPage(state, page),
          what: page.title,
        }).then(() => refocusRow(page.id, place, '.pfp-row-menu-button'));
      },
    };
    const moves = canMoveRows(state) ? moveActions(state, id, sendRow) : [];
    // Remove is there already on a phone.
    const groups = [
      aliasActions(page, !rowActions.length),
      rowActions,
      [folderAction],
      moves,
    ];
    return joinGroups(groups);
  }

  /**
   * A small card's memo popover (G.3): the memo, Edit (the save dialog,
   * at the memo's end, as the memo band's Edit) and Remove, which takes
   * the memo away and leaves the page, with Undo.
   * @param id The row's page id.
   * @return Null when the page or its memo is gone.
   */
  function memoView(id: string): MemoView | null {
    const page = state.pages.find(candidate => candidate.id === id);
    if (!page || !page.memo) return null;
    return {
      label: `Memo of "${page.title}"`,
      text: page.memo,
      actions: [
        {
          icon: 'edit',
          label: 'Edit memo',
          enabled: true,
          run: () => {
            rowMenu.close({restoreFocus: true});
            void openSaveDialog({url: page.url, editable: true, focus: 'memo'});
          },
        },
        {
          icon: 'trash',
          label: 'Remove memo',
          enabled: true,
          run: () => {
            const place = rowPlace(page.id);
            rowMenu.close();
            void removeMemo(page).then(() =>
              refocusRow(page.id, place, '.pfp-row-menu-button'),
            );
          },
        },
      ],
    };
  }

  /**
   * Takes a page's memo away, the page staying; the toast's Undo writes
   * it back. Both are edits, so a sync carries them.
   * @param page
   */
  async function removeMemo(page: ActiveRecord): Promise<void> {
    const memo = page.memo;
    try {
      await updatePage(user.id, page.id, {memo: '', memoWas: memo});
    } catch (err) {
      showToast(describeError(err), {error: true});
      return;
    }
    notifyPagesChanged();
    showToast('Memo removed.', {
      action: {
        label: 'Undo',
        run: () =>
          void updatePage(user.id, page.id, {memo, memoWas: ''}).then(
            () => {
              notifyPagesChanged();
              showToast('Memo put back.');
            },
            err => showToast(describeError(err), {error: true}),
          ),
      },
    });
  }

  /**
   * @return Whether the row's ✎ ✕ are hidden, so its ⋯ menu leads with
   *     them: on a phone (Resolved 43) and on small cards (G.3).
   */
  function buttonsInMenu(): boolean {
    return isMobileLayout() || state.layout === 'compact';
  }

  /**
   * The actions of a folder row's ⋯ menu (F-5): on a phone Rename and
   * Remove first, as a page's Edit and Remove; then the moves.
   * @param id The folder's id.
   */
  function folderMenuActions(id: string): Array<RowAction | null> {
    if (drag.isMoving() || state.committing) return [];
    const folder = state.liveFolders.find(each => each.id === id);
    if (!folder) return [];
    const rowActions = buttonsInMenu()
      ? [
          {
            label: 'Rename',
            enabled: true,
            run: () => {
              const place = rowPlace(folder.id);
              rowMenu.close({restoreFocus: true});
              void renameFolderAsked(user.id, folder).then(() =>
                refocusRow(folder.id, place, '.pfp-row-menu-button'),
              );
            },
          },
          {
            label: 'Remove',
            enabled: true,
            run: () => {
              rowMenu.close({restoreFocus: true});
              void removeFolderAsked(user.id, folder, pagesIn(folder.id));
            },
          },
        ]
      : [];
    const moves = canMoveRows(state) ? moveActions(state, id, sendRow) : [];
    return joinGroups([rowActions, moves]);
  }

  /**
   * @param groups
   * @return The groups that have actions, a separator between each two.
   */
  function joinGroups(
    groups: Array<Array<RowAction | null>>,
  ): Array<RowAction | null> {
    return groups
      .filter(group => group.length)
      .flatMap((group, i) => (i ? [null, ...group] : group));
  }

  /**
   * The answers to an alias the page's tag waits for, if it does (B.6):
   * the ALIASED chip's menu, and the first part of ⋯.
   * @param page
   * @param withRemove
   */
  function aliasActions(page: ActiveRecord, withRemove: boolean): RowAction[] {
    const to = statusOf(state, page.id).alias;
    if (!to) return [];
    const aliased = {page, to};
    const target = wikiPageUrl(to);
    const taken = !target || state.pages.some(other => other.url === target);
    const answer = (label: string, run: () => unknown): RowAction => ({
      label,
      enabled: true,
      run: () => {
        rowMenu.close({restoreFocus: true});
        void run();
      },
    });
    return [
      taken
        ? {label: `Replace: ${to} is saved already`, enabled: false, run() {}}
        : answer(`Replace with ${to}`, async () => {
            const done = await replaceAliased(user.id, aliased);
            if (done === 'moved') showToast(`Moved to ${to}.`);
            if (done === 'taken') showToast(`${to} is saved already.`);
          }),
      answer('Keep as it is', async () => {
        if ((await keepAliased(user.id, aliased)) === 'kept') {
          showToast('Kept. Not asked again unless the alias changes.');
        }
      }),
      ...(withRemove
        ? [answer('Remove', () => removeAliased(user.id, aliased))]
        : []),
    ];
  }

  /**
   * @param id A row's page or folder id.
   * @return Its place among the rows on view; -1 when not there.
   */
  function rowPlace(id: string): number {
    return tableRows(state).findIndex(each => each.dataset.id === id);
  }

  /**
   * After a window a row opened has closed and the list was drawn again,
   * the keyboard goes back to that row's button, or to the row in its
   * place when it left this page; the button it came from was replaced
   * with the row (final review FR25: the focus fell to the page). Only
   * when nothing else took the focus meanwhile. A row in its place that
   * does not show that button (a folder's ⋯ on a PC) takes the focus on
   * the first that can (review of FR25).
   * @param id
   * @param place Its place among the rows when the window opened.
   * @param button Which of the row's buttons.
   */
  async function refocusRow(id: string, place: number, button: string) {
    await reloading;
    const active = document.activeElement;
    if (active && active !== document.body && active.isConnected) return;
    const rows = tableRows(state);
    const row =
      rows.find(each => each.dataset.id === id) ??
      (place < 0 ? undefined : rows[Math.min(place, rows.length - 1)]);
    if (!row) return;
    // A control that is not shown does not take the focus.
    for (const target of [
      row.querySelector<HTMLElement>(button),
      ...row.querySelectorAll<HTMLElement>('input, button, a[href]'),
    ]) {
      target?.focus({preventScroll: true});
      if (target && document.activeElement === target) return;
    }
  }

  /**
   * Runs a menu move, then hands the keyboard back to the moved row, so a
   * second Move up goes on up (pre-release check P13: it went to the row
   * that took its place, and a second press undid the first); to the row
   * in its place when it left this page.
   * @param request
   * @param from The row's position in the whole custom order.
   * @param done Toast text.
   */
  async function sendRow(request: MoveRequest, from: number, done: string) {
    const place = from - pageOffset(state);
    rowMenu.close();
    if (drag.isMoving() || state.committing) return;
    if (await commitMove(request)) showToast(done);
    const rows = tableRows(state);
    const row =
      rows.find(each => each.dataset.id === request.id) ??
      rows[Math.min(place, rows.length - 1)];
    const next = row && row.querySelector<HTMLElement>('.pfp-row-menu-button');
    if (next) next.focus({preventScroll: true});
  }

  render();
  /** @return Whether a memo button opens the memo's popover (G.3). */
  function memoPopsUp(): boolean {
    return state.layout === 'compact' && !isMobileLayout();
  }

  /**
   * The memo buttons as the view and the window have them now: a memo
   * unfolded on a phone's card folds when the window turns into a PC's
   * or the view changes (it would stay unfolded, under a button that now
   * opens a popover), and the buttons say whether they open one.
   */
  function resetMemoButtons() {
    const popsUp = memoPopsUp();
    for (const row of element.querySelectorAll('.pfp-memo-open')) {
      row.classList.remove('pfp-memo-open');
    }
    for (const button of element.querySelectorAll('.pfp-memo-toggle')) {
      button.setAttribute('aria-expanded', 'false');
      if (popsUp) button.setAttribute('aria-haspopup', 'dialog');
      else button.removeAttribute('aria-haspopup');
    }
  }

  /** Puts the view picked on the page and on the switch (feature G). */
  function showView() {
    // Small cards are cards with less on them: they share the cards'
    // rules and add their own.
    element.classList.toggle('pfp-cards', state.layout !== 'table');
    element.classList.toggle('pfp-compact', state.layout === 'compact');
    for (const button of viewButtons) {
      button.setAttribute(
        'aria-pressed',
        String(button.classList.contains(`pfp-view-${state.layout}`)),
      );
    }
    resetMemoButtons();
    fitTypeChips();
  }
  showView();
  // The window crossing Danbooru's phone width: the popover closes (its
  // button may be a phone's now) and the memo buttons start again.
  window.matchMedia?.(MOBILE_QUERY).addEventListener?.('change', () => {
    rowMenu.close();
    resetMemoButtons();
  });

  return {
    element,
    reload,
    read: () => ({pages: state.pages, states: state.pageStates}),
    focusFilter,
    showPageFromUrl,
    showTop: () => {
      if (state.folderId !== null) goToFolder(null);
    },
    closeMenu: options => {
      rowMenu.close(options);
      selection.closeMenu();
    },
    showNotes,
  };
}
