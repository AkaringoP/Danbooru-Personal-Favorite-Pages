// The quick-jump popover and the phone drawer (phase 2, T2.4 #9; PLAN D7).
import {
  BACKDROP_GRACE_MS,
  DOUBLE_PRESS_SLOP_PX,
  DRAWER_SLIDE_MS,
  LIST_PATH,
  LOG_PREFIX,
  POPOVER_ID,
  POPOVER_LIMIT,
  POPOVER_LIST_ID,
  SORT_MODES,
  SWIPE_CLOSE_SHARE,
  SWIPE_FLICK_SPEED,
  SWIPE_START_PX,
} from '../config';
import type {SortMode} from '../config';
import {
  type ActiveFolder,
  byId,
  type FolderRecord,
  folderResolver,
  isActiveFolder,
  resolveFolder,
} from '../model/folder';
import {openableUrl} from '../model/latest';
import {
  customOrder,
  filterPages,
  listOrder,
  sortFolders,
  sortPages,
} from '../model/order';
import {showsNew, type PageState} from '../model/page-state';
import {isPinned} from '../model/record';
import type {ActiveRecord} from '../model/record';
import {describeStatus} from '../model/status';
import {classify, sanitizeUrl, toSitePath} from '../model/url';
import {getCurrentUser} from '../model/user';
import type {User} from '../model/user';
import {watchedNoun} from '../model/watch';
import {app, overlays, stateRefreshers, syncArrivals} from '../registry';
import {listAllFolders} from '../storage/folders';
import {listPageStates} from '../storage/page-state';
import {findSavedPage, listPages} from '../storage/pages';
import {saveSettings} from '../storage/settings';
import {
  describeError,
  ensureStyles,
  fitToVisualViewport,
  hideOverlay,
  holdKeys,
  isOverlayOpen,
  isShown,
  keepTouches,
  makeElement,
  prefersReducedMotion,
  showOverlay,
  trapFocus,
} from '../ui/dom';
import {makeIcon} from '../ui/icons';
import {makeNewChip, makeStatusChips} from '../ui/status';
import {countOf} from '../ui/text';
import {showToast} from '../ui/toast';
import {openHelpDialog} from './help';
import {folderHref} from './list-page/address';
import {defaultOrder, emptyListMessage, rememberOrder} from './order';
import {checkPageStates} from './page-status';
import {checkWatches} from './watch-check';
import {tokenExpiryText} from './sync/messages';
import {
  cachedArtistNames,
  isPlainClick,
  markNewItemsSeen,
  newItemsHref,
} from './watch-view';

/** A saved page among the panel's options. */
interface PageEntry {
  kind: 'page';
  page: ActiveRecord;
  /** Where it goes. */
  href: string;
  /** In the "New" group at the top (feature C). */
  fresh: boolean;
  /** Opens only the page's new items, which reads them. */
  marks: boolean;
  /**
   * The folder it is in, named on its address line: at the top, where
   * the pages of every folder can show together (F.6). Null for none,
   * and inside a folder, which the path above the list names.
   */
  folder: ActiveFolder | null;
}

/** A folder at the top of the list: entered, not opened (F.6). */
interface FolderEntry {
  kind: 'folder';
  folder: ActiveFolder;
  /** Its list page, for a new tab or the browser's own link handling. */
  href: string;
  /** Its pages in the order picked. */
  pages: ActiveRecord[];
}

/** One option of the panel. */
type Entry = PageEntry | FolderEntry;

/** At the top of the list: a page or a folder. */
type TopEntry = ActiveRecord | ActiveFolder;

/** @return Whether the entry is a folder. */
function isFolder(entry: TopEntry): entry is ActiveFolder {
  return !('url' in entry);
}

/** @return What tells an option from the others, for keeping the pick. */
function entryKey(entry: Entry): string {
  return entry.kind === 'folder'
    ? `folder:${entry.folder.id}`
    : `${entry.fresh ? 'new' : 'page'}:${entry.page.id}`;
}

/** The filter's hint at the top of the list. */
const FILTER_PLACEHOLDER = 'Filter by title, memo or URL';

/**
 * The drawer's history entries carry this in their state: `{id, depth}`,
 * the opening of the drawer that made them and how deep they are.
 */
const PANEL_STATE_KEY = 'pfpPanel';

/** @return Whether the value is an object whose fields can be read. */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/** For pagehide and bfcache restores: never touches the history. */
export function closePopover(): void {
  if (overlays.popoverClose) overlays.popoverClose({leaveHistory: true});
}

/**
 * The list hotkey: a command-palette list of the account's pages. Typing
 * filters it, the arrow keys pick one, Enter goes there and Shift+Enter
 * opens it in a new tab. On a saved page the pick starts at that page.
 * The popover opens before the pages are read, so nothing typed in the
 * meantime reaches the page underneath.
 * @param options `drawer` slides the
 *     same list in from the right (the phone menu, Resolved 39);
 *     `focusFilter` false keeps a tap from raising the on-screen keyboard.
 * @return Whether it opened.
 */
export function openPopover({
  drawer = false,
  focusFilter = true,
}: {drawer?: boolean; focusFilter?: boolean} = {}): boolean {
  const user = getCurrentUser();
  if (!user || isOverlayOpen()) return false;
  renderPopover(user, {drawer, focusFilter});
  return true;
}

/**
 * The drawer's switch for opening it by a double tap on the logo (v2.7.0,
 * user request 2026-12-16), as Settings' `logoPanel`: saved at once, and
 * put back with a toast if saving fails.
 * @return The checkbox and its label.
 */
function makeLogoSwitch(): HTMLElement {
  const box = makeElement('input', {
    type: 'checkbox',
    checked: app.settings.logoPanel,
  });
  box.addEventListener('change', () => {
    const before = app.settings;
    app.settings = {...app.settings, logoPanel: box.checked};
    saveSettings({logoPanel: box.checked}).catch(err => {
      console.error(LOG_PREFIX, err);
      app.settings = before;
      box.checked = before.logoPanel;
      showToast(describeError(err), {error: true});
    });
  });
  return makeElement(
    'label',
    {
      className: 'pfp-check pfp-popover-logo',
      title:
        'Double-tap the Danbooru logo to open this panel. Off, the logo ' +
        'goes home at once.',
    },
    [
      box,
      // Two lines (v2.7.1): the name, and what it does under it in small
      // muted letters, so it says what it is in the width of one line.
      makeElement('span', {className: 'pfp-popover-logo-text'}, [
        makeElement('span', {}, ['Logo double tap']),
        ' ',
        makeElement('span', {className: 'pfp-popover-logo-note'}, [
          'opens this panel',
        ]),
      ]),
    ],
  );
}

function renderPopover(
  user: User,
  {drawer, focusFilter}: {drawer: boolean; focusFilter: boolean},
): void {
  ensureStyles();
  const returnFocus = document.activeElement;
  /** As stored; null until loaded. */
  let pages: ActiveRecord[] | null = null;
  /** Every folder of the account, removed ones included, by id (F). */
  let folders = new Map<string, FolderRecord>();
  /** The live folders, by id. */
  let liveFolders = new Map<string, ActiveFolder>();
  /** The live folder each page is in, by page id; null for none. */
  let pageFolders = new Map<string, string | null>();
  /** The pages of each live folder, and with null those in none. */
  let groups = new Map<string | null, ActiveRecord[]>();
  /** The folder on view; null for the top of the list (F.6). */
  let folderId: string | null = null;
  /**
   * When the folder on view last changed, and where the press that changed
   * it was (null for a key or Back). A press there within
   * BACKDROP_GRACE_MS is the second half of a double click or a double
   * tap, which would press what the redraw put under it: a row, All,
   * Close, Manage (F.6 review; final review FR6).
   */
  let movedAt = -Infinity;
  let movedFrom: {x: number; y: number} | null = null;
  /** The last press the panel let through. */
  let lastPress: {x: number; y: number; at: number} | null = null;
  // The arrangements in the order picked, until the list or the order
  // changes: a filter applies on every key.
  let parts = new Map<string | null, ActiveRecord[]>();
  let topLevel: TopEntry[] | null = null;
  let everything: ActiveRecord[] | null = null;
  /** The pages' stored states, by id (features B and C). */
  let states = new Map<string, PageState>();
  /** Cached artist names, for the new posts of watched artist pages. */
  let artistNames = new Map<number, string>();
  /** What is listed, in option order, and the options. */
  let shown: Entry[] = [];
  let options: HTMLElement[] = [];
  let selected = -1;
  /** The saved page being viewed, as the save button finds it. */
  let currentId: string | null = null;
  // Hover selects only when the pointer really moves, so an option that
  // keyboard scrolling slides under a resting pointer is not picked.
  let lastPointer: {x: number; y: number} | null = null;

  const filterInput = makeElement('input', {
    type: 'search',
    className: 'pfp-popover-filter',
    placeholder: FILTER_PLACEHOLDER,
    autocomplete: 'off',
    spellcheck: 'false',
    role: 'combobox',
    'aria-label': 'Filter favorite pages',
    'aria-autocomplete': 'list',
    'aria-expanded': 'true',
    'aria-controls': POPOVER_LIST_ID,
    oninput: () => render(),
  });
  // The order the list is in; starts as the remembered one and follows
  // what is picked here or on the list page (Resolved 37).
  let {mode, dir} = defaultOrder();
  const sortSelect = makeElement(
    'select',
    {
      className: 'pfp-popover-sort',
      'aria-label': 'Sort by',
      onchange: () => {
        // The options are SORT_MODES values.
        mode = sortSelect.value as SortMode;
        dir = SORT_MODES.find(({value}) => value === mode)!.dir;
        applyOrder();
      },
    },
    SORT_MODES.map(({value, label}) =>
      makeElement('option', {value, text: label}),
    ),
  );
  // What the order chip shows; the select lies unseen over it, as on
  // the list page (user request, 2026-12-04).
  const sortLabel = makeElement('span', {className: 'pfp-sort-label'});
  const dirButton = makeElement(
    'button',
    {
      type: 'button',
      className: 'pfp-popover-dir pfp-sort-dir',
      onclick: () => {
        dir = dir === 'asc' ? 'desc' : 'asc';
        applyOrder();
      },
    },
    [makeIcon('up')],
  );
  const list = makeElement('div', {
    id: POPOVER_LIST_ID,
    className: 'pfp-popover-list',
    role: 'listbox',
    'aria-label': 'Favorite pages',
    onpointermove: onPointerMove,
    onclick: onOptionClick,
    onauxclick: onOptionAuxClick,
    // Options never hold the focus (the keys work from the filter); a
    // browser that focuses one anyway, e.g. for a context menu, gives it
    // straight back.
    onfocusin: () => filterInput.focus(),
  });
  // Inside a folder: back to the top, and where it is (F.6; mock-up 13,
  // user decision "A로", 2026-12-05).
  const pathName = makeElement('span', {className: 'pfp-popover-folder-name'});
  const pathCount = makeElement('span', {
    className: 'pfp-popover-folder-count',
  });
  const pathBar = makeElement('div', {className: 'pfp-popover-path'}, [
    makeElement(
      'button',
      {
        type: 'button',
        className: 'pfp-popover-back',
        'aria-label': 'Back to All',
        onclick: () => leaveFolder(),
      },
      [makeIcon('prev'), makeElement('span', {text: 'All'})],
    ),
    makeElement('span', {
      className: 'pfp-popover-path-separator',
      'aria-hidden': 'true',
      text: '›',
    }),
    makeElement('span', {className: 'pfp-popover-folder'}, [
      makeIcon('folder-open'),
      pathName,
    ]),
    pathCount,
  ]);
  pathBar.hidden = true;
  // Entering a folder and leaving it, said to screen readers.
  const status = makeElement('div', {
    className: 'pfp-live',
    role: 'status',
    'aria-live': 'polite',
  });
  const message = makeElement('p', {className: 'pfp-popover-message'});
  // Sync's token runs out within the week (feature E, E.6).
  const expiry = tokenExpiryText(user.id);
  const manage = makeElement('a', {
    className: 'pfp-popover-manage',
    href: LIST_PATH,
    text: 'Manage →',
  });
  const keyHint = (keys: string[], label: string) =>
    makeElement('span', {}, [
      ...keys.map(key => makeElement('kbd', {text: key})),
      ` ${label}`,
    ]);
  // Shown once the list is read, where they apply (showPlace).
  const intoHint = keyHint(['→'], 'into folder');
  const backHint = keyHint(['←'], 'back');
  intoHint.hidden = true;
  backHint.hidden = true;
  const panel = makeElement(
    'div',
    {
      className: drawer ? 'pfp-popover pfp-drawer' : 'pfp-popover',
      role: 'dialog',
      'aria-modal': 'true',
      'aria-label': 'Favorite Pages',
      // Holds the focus when the filter is left alone (opened by a tap).
      tabindex: -1,
      onkeydown: onKeydown,
      // Keeps the focus in the filter when an option or the panel itself is
      // pressed; a click on an option still follows its link.
      // (A select must get its press, or it would never open.)
      onmousedown: (event: MouseEvent) => {
        if (event.target !== filterInput && event.target !== sortSelect) {
          event.preventDefault();
        }
      },
    },
    [
      // A press takes it to the place it names (final review R51).
      ...(expiry
        ? [
            makeElement('button', {
              type: 'button',
              className: 'pfp-popover-notice',
              text: expiry,
              onclick: () => {
                close();
                void openHelpDialog({tab: 'settings', toSync: true});
              },
            }),
          ]
        : []),
      makeElement('div', {className: 'pfp-popover-bar'}, [
        makeElement('span', {className: 'pfp-search'}, [
          makeIcon('search'),
          filterInput,
        ]),
        makeElement('span', {className: 'pfp-sort-chip'}, [
          sortSelect,
          makeElement('span', {className: 'pfp-view-chip'}, [
            makeIcon('sort'),
            sortLabel,
            makeIcon('chevron'),
          ]),
        ]),
        dirButton,
      ]),
      pathBar,
      status,
      list,
      message,
      makeElement('div', {className: 'pfp-popover-footer'}, [
        makeElement('span', {className: 'pfp-popover-keys'}, [
          keyHint(['↑', '↓'], 'select'),
          intoHint,
          backHint,
          keyHint(['Enter'], 'open'),
          keyHint(['Shift', 'Enter'], 'new tab'),
          keyHint(['Esc'], 'close'),
        ]),
        // The drawer has no Esc key, and a tap beside it is easy to miss
        // (final review R49).
        drawer
          ? makeElement('button', {
              type: 'button',
              className: 'pfp-popover-close',
              text: 'Close',
              onclick: () => close(),
            })
          : null,
        drawer ? makeLogoSwitch() : null,
        manage,
      ]),
    ],
  );
  // Same backdrop rule as the save dialog: press and release on it.
  let pressedBackdrop = false;
  const overlay = makeElement(
    'div',
    {
      id: POPOVER_ID,
      className: drawer
        ? 'pfp-overlay pfp-popover-overlay pfp-drawer-overlay'
        : 'pfp-overlay pfp-popover-overlay',
      onpointerdown: (event: PointerEvent) => {
        pressedBackdrop = event.target === overlay;
      },
      onclick: (event: MouseEvent) => {
        // The second half of a double click that changed the folder: the
        // panel may have shrunk from under it (review of FR6).
        if (
          pressedBackdrop &&
          event.target === overlay &&
          !isSecondPress(event)
        ) {
          close();
        }
      },
    },
    [panel],
  );

  function setMessage(text: string) {
    message.textContent = text;
    message.hidden = !text;
  }

  /**
   * Reads the pages; again, keeping the pick, when the list changed while
   * the panel is open (a check found new items, say).
   * @param again
   */
  async function load(again = false) {
    try {
      if (!again) {
        await app.settingsReady;
        ({mode, dir} = defaultOrder());
        showOrder();
      }
      const here = sanitizeUrl(location.href);
      const [saved, allFolders, stored, names, current] = await Promise.all([
        listPages(user.id),
        listAllFolders(user.id),
        // The panel is still worth showing without them.
        listPageStates(user.id).catch(err => {
          console.warn(LOG_PREFIX, 'page states unavailable', err);
          return new Map<string, PageState>();
        }),
        cachedArtistNames(user.id),
        here.ok
          ? findSavedPage(user.id, here.url).catch(err => {
              console.warn(LOG_PREFIX, 'current page lookup failed', err);
              return null;
            })
          : null,
      ]);
      pages = saved;
      folders = byId(allFolders);
      liveFolders = byId(allFolders.filter(isActiveFolder));
      pageFolders = new Map();
      groups = new Map([[null, []]]);
      for (const folder of liveFolders.keys()) groups.set(folder, []);
      const resolve = folderResolver(folders);
      for (const page of saved) {
        const at = resolve(page.folderId);
        pageFolders.set(page.id, at);
        groups.get(at)!.push(page);
      }
      forgetOrder();
      currentId = current ? current.id : null;
      states = stored;
      artistNames = names;
      if (!again) {
        // Opened on a page in a folder: in that folder, at that page (F.6),
        // whether or not something was typed while the list was read: a
        // filter that finds nothing there looks in the other folders
        // (final review FR11). No history entry: Back closes the drawer,
        // as it was opened (only a folder entered adds one).
        const at = current ? (pageFolders.get(current.id) ?? null) : null;
        if (at !== null) {
          placeFolder(at);
          announce(`In the folder ${liveFolders.get(at)!.name}`);
        }
      } else if (folderId !== null && !liveFolders.has(folderId)) {
        // Removed meanwhile, here or by a sync: the folder it was merged
        // into, or the top. A folder entry left behind would make the
        // next Back do nothing: Back takes it away and shows the top.
        const live = resolveFolder(folders, folderId);
        if (live === null && folderEntry) {
          folderEntry = false;
          stepBack();
        }
        placeFolder(live);
        // Said, as the list page's toast says it (final review FR25).
        announce(
          live === null
            ? 'That folder is not there any more. All pages'
            : `In the folder ${liveFolders.get(live)!.name}`,
        );
      }
      // Once the list shows, with what it read: started together, the
      // two reads of 10,000 pages took 650 ms (final review R40). The
      // pages never checked here, such as those a sync brought in, as
      // the list page would (user request, 2026-12-04; the day's round
      // stays the list page's), and the watches beside them, not after:
      // a long check held NEW back (pre-release check P4). A watch whose
      // page moves meanwhile is not recorded (recordWatchCheck).
      if (!again) {
        const read = {pages: saved, states};
        void checkPageStates(user, read, 'unchecked');
        void checkWatches(user, undefined, read);
      }
    } catch (err) {
      console.error(LOG_PREFIX, err);
      setMessage(describeError(err));
      return;
    }
    render({keep: again});
  }

  /** Whether a page shows NEW (showsNew). */
  function hasNews(page: ActiveRecord): boolean {
    return showsNew(page, states.get(page.id));
  }

  /** The list or the order changed: arrange the parts again. */
  function forgetOrder() {
    parts = new Map();
    topLevel = null;
    everything = null;
  }

  /**
   * @param at A live folder's id; null for the pages in none.
   * @return Its pages in the order picked.
   */
  function partOf(at: string | null): ActiveRecord[] {
    let part = parts.get(at);
    if (!part) {
      part = sortPages(groups.get(at) ?? [], mode, dir);
      parts.set(at, part);
    }
    return part;
  }

  /**
   * The top of the list as the list page arranges it (F-5): the folders
   * and the pages in none, one custom order, or in any other order the
   * folders first, as a file manager lists them.
   */
  function topOfList(): TopEntry[] {
    topLevel ??=
      mode === 'custom'
        ? customOrder<TopEntry>([
            ...(groups.get(null) ?? []),
            ...liveFolders.values(),
          ])
        : [
            ...sortFolders([...liveFolders.values()], mode, dir),
            ...partOf(null),
          ];
    return topLevel;
  }

  /**
   * Every page, in every folder: what a filter at the top looks through,
   * the custom order with each folder's pages at its place.
   */
  function allPages(): ActiveRecord[] {
    everything ??=
      mode === 'custom'
        ? listOrder(pages ?? [], folders)
        : sortPages(pages ?? [], mode, dir);
    return everything;
  }

  /**
   * Shows a folder's pages, or the top of the list (F.6), where the
   * folder left takes the pick. The filter's text stays: a folder is
   * entered only with none typed, and leaving one with some looks for it
   * in every folder.
   * @param id A live folder's id; null for the top.
   */
  function showFolder(id: string | null) {
    const left = folderId;
    placeFolder(id);
    render({pick: left ?? undefined});
  }

  /**
   * Puts the panel in a folder, or at the top, but draws nothing: render
   * names where it is.
   * @param id A live folder's id; null for the top.
   */
  function placeFolder(id: string | null) {
    folderId = id;
    movedAt = performance.now();
    // Changed by the press being handled, if any.
    movedFrom = lastPress && movedAt - lastPress.at < 100 ? lastPress : null;
    // The focus stays in the panel when the path it was on goes.
    if (id === null && pathBar.contains(document.activeElement)) {
      (focusFilter ? filterInput : panel).focus({preventScroll: true});
    }
    list.scrollTop = 0;
  }

  /**
   * Names where the panel is: the path, the filter's hint and the
   * names a screen reader reads. Every render, so a folder renamed
   * meanwhile (another tab, a sync) shows its new name.
   * @param folder The folder on view.
   * @param count How many pages it holds.
   */
  function showPlace(folder: ActiveFolder | undefined, count: number) {
    filterInput.placeholder = folder
      ? `Filter ${folder.name}`
      : FILTER_PLACEHOLDER;
    filterInput.setAttribute(
      'aria-label',
      folder ? `Filter the folder ${folder.name}` : 'Filter favorite pages',
    );
    list.setAttribute(
      'aria-label',
      folder ? `Pages in the folder ${folder.name}` : 'Favorite pages',
    );
    pathBar.hidden = !folder;
    pathName.textContent = folder ? folder.name : '';
    pathCount.textContent = folder ? countOf(count, 'page') : '';
    intoHint.hidden = folder !== undefined || !liveFolders.size;
    backHint.hidden = !folder;
  }

  /**
   * Into a folder: on a phone Back comes out of it again (F.6). Found by
   * its name at the top, it opens with the filter cleared.
   */
  function enterFolder(id: string) {
    // A page is opening: the history is on its way back for it, or the
    // page takes the drawer's entry's place (final review FR22).
    if (leaving !== null || replacing) return;
    if (depth === 1 && !folderEntry) {
      pushEntry(2, id);
      folderEntry = true;
    } else if (depth === 2 && folderEntry) {
      // From one folder into another ("In other folders"): its entry
      // names the new one, which Forward then brings back.
      const state: unknown = history.state;
      history.replaceState(
        {
          ...(isRecord(state) ? state : {}),
          [PANEL_STATE_KEY]: {id: historyId, depth: 2, folder: id},
        },
        '',
      );
    }
    filterInput.value = '';
    showFolder(id);
    const name = liveFolders.get(id)?.name ?? '';
    announce(`${name}: ${countOf(partOf(id).length, 'page')}`);
  }

  /** Out to the top, by ←, the path's All; Back on a phone too. */
  function leaveFolder() {
    if (folderId === null || leaving !== null || replacing) return;
    // The folder's history entry goes too.
    if (folderEntry) {
      folderEntry = false;
      stepBack();
    }
    showFolder(null);
    announce('All pages');
  }

  /** Said to screen readers: where the panel went. */
  function announce(text: string) {
    status.textContent = text;
  }

  function showOrder() {
    sortSelect.value = mode;
    sortLabel.textContent = SORT_MODES.find(({value}) => value === mode)!.label;
    dirButton.disabled = mode === 'custom';
    dirButton.classList.toggle('pfp-sort-desc', dir === 'desc');
    dirButton.setAttribute(
      'aria-label',
      dir === 'asc' ? 'Ascending order' : 'Descending order',
    );
  }

  /** The order was changed here: re-sort, remember it, keep typing. */
  function applyOrder() {
    showOrder();
    rememberOrder(mode, dir);
    (focusFilter ? filterInput : panel).focus({preventScroll: true});
    if (pages === null) return;
    forgetOrder();
    render();
  }

  /**
   * @param options `keep`: the pick stays where it is, when it is still
   *     listed; `pick`: the folder to pick at the top (the one left).
   */
  function render({keep = false, pick}: {keep?: boolean; pick?: string} = {}) {
    if (pages === null) return;
    const kept = keep ? shown[selected] : undefined;
    const typed = filterInput.value.trim() !== '';
    const folder = folderId === null ? undefined : liveFolders.get(folderId);
    // Inside a folder its pages; at the top a filter looks in every
    // folder, as the list page's does (F-5), and the folders whose names
    // hold the text come first: past the rows shown, a folder could not
    // be reached otherwise (F.6 review).
    const scope = folder ? partOf(folder.id) : typed ? allPages() : null;
    const matches: TopEntry[] = scope
      ? [
          ...(folder ? [] : foldersNamed(filterInput.value)),
          ...filterPages(scope, filterInput.value),
        ]
      : topOfList();
    // Typed in a folder that holds none of it: the other folders that
    // match and their pages, under their own heading, so Enter still
    // opens one (final review FR11, user decision 2026-12-05); folders by
    // name first, as at the top (review of FR11).
    const elsewhere: TopEntry[] =
      folder && typed && !matches.length
        ? [
            ...foldersNamed(filterInput.value).filter(
              each => each.id !== folder.id,
            ),
            ...filterPages(
              allPages().filter(page => pageFolders.get(page.id) !== folder.id),
              filterInput.value,
            ),
          ]
        : [];
    // Feature C: while nothing is typed, the pages that show NEW come
    // first again: watched pages open only their new items, unread forum
    // topics open as saved (opening them reads them). Settings can leave
    // them in their place, with the label only (user request,
    // 2026-12-04). At the top those of every folder, each named: the
    // navbar's dot speaks for all of them; in a folder its own only, so
    // its pages are not pushed out of sight (final review FR5, user
    // decision 2026-12-05).
    const fresh: PageEntry[] =
      typed || !app.settings.newFirst
        ? []
        : (folder ? partOf(folder.id) : allPages())
            .filter(hasNews)
            .map(page => pageEntry(page, true));
    const listed = matches
      .slice(0, POPOVER_LIMIT)
      .map(entry =>
        isFolder(entry) ? makeFolderEntry(entry) : pageEntry(entry, false),
      );
    const others = elsewhere
      .slice(0, POPOVER_LIMIT)
      .map(entry =>
        isFolder(entry) ? makeFolderEntry(entry) : pageEntry(entry, false),
      );
    shown = [...fresh, ...listed, ...others];
    options = shown.map(makeOption);
    const group = (label: string, members: HTMLElement[], className = '') =>
      makeElement(
        'div',
        {
          className: `pfp-option-group ${className}`.trim(),
          role: 'group',
          'aria-label': label,
        },
        [
          makeElement('div', {
            className: 'pfp-option-group-label',
            'aria-hidden': 'true',
            text: label,
          }),
          ...members,
        ],
      );
    list.replaceChildren(
      ...(fresh.length ? [group('New', options.slice(0, fresh.length))] : []),
      ...options.slice(fresh.length, fresh.length + listed.length),
      ...(others.length
        ? [
            group(
              'In other folders',
              options.slice(-others.length),
              'pfp-option-group-others',
            ),
          ]
        : []),
    );
    // The pin column takes room only while something is pinned.
    list.classList.toggle(
      'pfp-has-pinned',
      shown.some(entry =>
        isPinned(entry.kind === 'folder' ? entry.folder : entry.page),
      ),
    );
    // In a folder, the folder on the list page.
    const held = folder ? partOf(folder.id).length : pages.length;
    manage.href = folderHref(folder ? folder.id : null);
    manage.textContent = `Manage (${held.toLocaleString('en')}) →`;
    showPlace(folder, held);
    const hidden =
      matches.length - listed.length + (elsewhere.length - others.length);
    if (!pages.length && !liveFolders.size) {
      setMessage(emptyListMessage());
    } else if (!matches.length && !elsewhere.length) {
      setMessage(
        !typed
          ? 'No pages in this folder yet.'
          : folder
            ? 'No pages in this folder or any other match the filter.'
            : 'No pages match the filter.',
      );
    } else {
      setMessage(
        hidden
          ? `…and ${hidden.toLocaleString('en')} more (refine the filter)`
          : '',
      );
    }
    const still = kept
      ? shown.findIndex(entry => entryKey(entry) === entryKey(kept))
      : -1;
    if (still >= 0) {
      select(still, false);
      return;
    }
    const left =
      pick === undefined
        ? -1
        : shown.findIndex(
            entry => entry.kind === 'folder' && entry.folder.id === pick,
          );
    if (left >= 0) {
      select(left);
      return;
    }
    // The page being viewed while nothing is typed (user request,
    // 2026-12-03), or at the top the folder it is in; else the first
    // option.
    const at = currentId === null ? null : (pageFolders.get(currentId) ?? null);
    const here = typed
      ? -1
      : shown.findIndex(entry =>
          entry.kind === 'page'
            ? !entry.fresh && entry.page.id === currentId
            : entry.folder.id === at,
        );
    select(here >= 0 ? here : shown.length ? 0 : -1);
  }

  /**
   * @param page
   * @param fresh In the "New" group.
   */
  function pageEntry(page: ActiveRecord, fresh: boolean): PageEntry {
    const href = fresh
      ? newItemsHref(page.url, states.get(page.id)?.watch, artistNames)
      : null;
    // Named unless it is the folder on view, which the path names.
    const at = pageFolders.get(page.id) ?? null;
    return {
      kind: 'page',
      page,
      href: href ?? openableUrl(page.url),
      fresh,
      marks: href !== null,
      folder: at === null || at === folderId ? null : liveFolders.get(at)!,
    };
  }

  /**
   * @param query What is typed.
   * @return The live folders whose names hold it, letter case aside, in
   *     the order picked.
   */
  function foldersNamed(query: string): ActiveFolder[] {
    const needle = query.trim().toLowerCase();
    return sortFolders([...liveFolders.values()], mode, dir).filter(folder =>
      folder.name.toLowerCase().includes(needle),
    );
  }

  function makeFolderEntry(folder: ActiveFolder): FolderEntry {
    return {
      kind: 'folder',
      folder,
      href: folderHref(folder.id),
      pages: partOf(folder.id),
    };
  }

  /**
   * Options are links, so the browser's own middle-click, Ctrl+click and
   * link preview work on them; the focus stays in the filter. A folder's
   * goes to its list page.
   * @param entry
   * @param index
   */
  function makeOption(entry: Entry, index: number): HTMLElement {
    if (entry.kind === 'folder') return makeFolderOption(entry, index);
    const {page} = entry;
    const status = describeStatus(states.get(page.id));
    const here = !entry.fresh && page.id === currentId;
    return makeElement(
      'a',
      {
        id: `${POPOVER_LIST_ID}-${index}`,
        className: [
          'pfp-option',
          status.dim ? 'pfp-option-dim' : '',
          status.strike ? 'pfp-option-strike' : '',
        ]
          .filter(Boolean)
          .join(' '),
        role: 'option',
        href: entry.href,
        tabindex: -1,
        'aria-selected': 'false',
        'aria-current': here ? 'page' : null,
      },
      [
        makeElement('span', {className: 'pfp-option-head'}, [
          makeElement('span', {
            className: 'pfp-option-title',
            text: page.title,
          }),
          // The page being viewed says so wherever it is listed (F.6;
          // mock-up 13), as the panel may open in its folder.
          here
            ? makeElement('span', {
                className: 'pfp-option-here',
                text: 'This page',
              })
            : null,
          makeElement('span', {
            className: 'pfp-chip',
            'data-type': classify(page.url),
            text: classify(page.url),
          }),
          pinSlot(isPinned(page)),
        ]),
        // The chips lead the address line, so the title keeps its room.
        // A "New" option shows the address of its new items; at the top
        // the page's folder comes before it, as on the list page (F.6).
        makeElement('span', {className: 'pfp-option-url'}, [
          makeStatusChips(
            status,
            undefined,
            hasNews(page) ? [makeNewChip(watchedNoun(page.url))] : [],
          ),
          entry.folder
            ? makeElement(
                'span',
                {
                  className: 'pfp-option-in',
                  title: `In the folder ${entry.folder.name}`,
                },
                [
                  makeIcon('folder'),
                  // Read apart from the address that follows.
                  makeElement('span', {
                    className: 'pfp-live',
                    text: 'In the folder ',
                  }),
                  entry.folder.name,
                  makeElement('span', {className: 'pfp-live', text: ','}),
                ],
              )
            : null,
          toSitePath(entry.marks ? entry.href : page.url),
        ]),
        // One line, cut short; the tooltip shows it whole, as the list
        // page's does (user request, 2026-12-04).
        page.memo
          ? makeElement('span', {
              className: 'pfp-option-memo',
              title: page.memo,
              text: page.memo,
            })
          : null,
      ],
    );
  }

  /**
   * A folder at the top: its name, how many pages it holds and how many
   * of them show NEW or need a look (F.6; mock-up 13; the titles in it
   * under them went, user request, 2026-12-05). Enter, → or a click goes
   * into it.
   * @param entry
   * @param index
   */
  function makeFolderOption(entry: FolderEntry, index: number): HTMLElement {
    const {folder, pages: inside} = entry;
    const fresh = inside.filter(hasNews).length;
    const stale = inside.filter(
      page => describeStatus(states.get(page.id)).stale,
    ).length;
    return makeElement(
      'a',
      {
        id: `${POPOVER_LIST_ID}-${index}`,
        className: 'pfp-option pfp-option-folder',
        role: 'option',
        href: entry.href,
        tabindex: -1,
        'aria-selected': 'false',
        // The name first, as it shows (WCAG's label in name).
        'aria-label': [
          folder.name,
          'folder',
          countOf(inside.length, 'page'),
          fresh ? `${fresh.toLocaleString('en')} NEW` : '',
          stale ? `${stale.toLocaleString('en')} stale` : '',
        ]
          .filter(Boolean)
          .join(', '),
      },
      [
        makeElement('span', {className: 'pfp-option-head'}, [
          makeIcon('folder'),
          // The counts go under the name where both would not fit, so
          // the name keeps some room (F.6 review: at 320px large counts
          // left it none).
          makeElement('span', {className: 'pfp-option-name-line'}, [
            makeElement('span', {
              className: 'pfp-option-title',
              text: folder.name,
            }),
            makeElement('span', {className: 'pfp-option-sums'}, [
              makeElement('span', {
                className: 'pfp-option-count',
                text: countOf(inside.length, 'page'),
              }),
              fresh
                ? makeElement('span', {
                    className: 'pfp-status pfp-status-new',
                    text: `${fresh.toLocaleString('en')} NEW`,
                  })
                : null,
              stale
                ? makeElement('span', {
                    className: 'pfp-status pfp-folder-stale',
                    text: `${stale.toLocaleString('en')} stale`,
                  })
                : null,
            ]),
          ]),
          makeIcon('next'),
          pinSlot(isPinned(folder)),
        ]),
      ],
    );
  }

  /**
   * A pin for a pinned entry, a blank of the same width otherwise, so the
   * chips stay in a column (Resolved 52). Last in the line, so the pins
   * line up whatever the chip's length. Pinning itself is on the list
   * page.
   * @param pinned
   */
  function pinSlot(pinned: boolean): HTMLElement {
    return pinned
      ? makeElement(
          'span',
          {
            className: 'pfp-option-pin',
            role: 'img',
            'aria-label': 'Pinned',
            title: 'Pinned',
          },
          [makeIcon('pin')],
        )
      : makeElement('span', {
          className: 'pfp-option-pin pfp-option-pin-off',
        });
  }

  /**
   * @param index -1 for none.
   * @param scroll Whether to bring the option into view.
   */
  function select(index: number, scroll = true) {
    if (options[selected]) {
      options[selected].setAttribute('aria-selected', 'false');
    }
    selected = index;
    const option = options[index];
    if (!option) {
      filterInput.removeAttribute('aria-activedescendant');
      return;
    }
    option.setAttribute('aria-selected', 'true');
    filterInput.setAttribute('aria-activedescendant', option.id);
    if (scroll) revealOption(option);
  }

  /**
   * Brings an option into view by scrolling the list alone. Not
   * scrollIntoView: that also scrolls every ancestor, and while the
   * phone drawer slides in it scrolled the overlay sideways, which made
   * the panel jump into place and then drift (Resolved 44).
   * @param option
   */
  function revealOption(option: HTMLElement) {
    const box = list.getBoundingClientRect();
    const rect = option.getBoundingClientRect();
    if (rect.top < box.top) {
      list.scrollTop -= box.top - rect.top;
    } else if (rect.bottom > box.bottom) {
      list.scrollTop += rect.bottom - box.bottom;
    }
  }

  /** @param step 1 or -1; wraps around at either end. */
  function moveSelection(step: number) {
    if (!shown.length) return;
    select((selected + step + shown.length) % shown.length);
  }

  /**
   * @param index
   * @param newTab
   */
  function go(index: number, newTab: boolean) {
    const entry = shown[index];
    if (!entry) return;
    const url = entry.href;
    if (entry.kind === 'folder') {
      if (!newTab) {
        enterFolder(entry.folder.id);
        return;
      }
      // Its list page, as a page's option opens.
      close();
      setTimeout(() => window.open(url, '_blank', 'noopener'));
      return;
    }
    if (newTab) {
      close();
      if (entry.marks) void markNewItemsSeen(user, entry.page);
      // Opened from a later task: Chromium reads the modifier keys of the
      // event being handled, and a held Shift would turn the tab into a
      // new window, as Shift+click does. The key press still counts as
      // user activation then, so the popup blocker lets it through.
      setTimeout(() => window.open(url, '_blank', 'noopener'));
    } else if (entry.marks) {
      // Read before leaving, so the leaving cannot cut the write short.
      void markNewItemsSeen(user, entry.page, {leaving: true}).then(() =>
        navigate(url),
      );
    } else {
      // Stays open until the page unloads; pagehide closes it before the
      // page can enter the bfcache.
      navigate(url);
    }
  }

  // --- Phone drawer and the back button (Resolved 46) ---
  // Opening the drawer adds a history entry for the same address, so
  // Android's Back closes the drawer instead of leaving the page. Closing
  // it any other way takes that entry away again, and a link followed from
  // the drawer takes its place, so Back never has a dead press. Entering
  // a folder adds one more, so Back comes out of the folder first (F.6,
  // user decision 2026-12-05); leaving it by All or ← takes it away.
  // Each entry says in its state which opening of the drawer made it and
  // how deep it is, so a popstate is read from where it arrived: two
  // presses before it (All, then Close), or Back's long-press menu
  // jumping two entries, never leave the count wrong (F.6 review).

  /** Names this opening's entries: another opening's never count. */
  const historyId =
    Date.now().toString(36) + Math.random().toString(36).slice(2);
  /**
   * How deep the current entry is: 0 the page's own (or none of this
   * opening's), 1 the drawer's, 2 a folder's entered in it. Lowered as
   * soon as a back() is asked for; read again from the entry on popstate.
   */
  let depth = 0;
  /** Backs asked for whose popstate has not come yet. */
  let pendingBacks = 0;
  /** Whether the folder on view came with an entry (entered, not opened). */
  let folderEntry = false;
  /** Where to go once Back has taken the folder's entry away. */
  let leaving: string | null = null;
  /**
   * A page is taking the drawer's entry's place: another tap while it
   * loads takes that place too, or the entry would stay under it, a dead
   * Back (final review FR22).
   */
  let replacing = false;

  /** @return This opening's mark in the current entry, if any. */
  function entryMark(): Record<string, unknown> | undefined {
    const state: unknown = history.state;
    const mark = isRecord(state) ? state[PANEL_STATE_KEY] : undefined;
    return isRecord(mark) && mark.id === historyId ? mark : undefined;
  }

  /** @return How deep the current entry is, as its state says. */
  function entryDepth(): number {
    const depth = entryMark()?.depth;
    return typeof depth === 'number' ? depth : 0;
  }

  /**
   * Adds an entry that deep, keeping the page's own state beside it.
   * @param to
   * @param folder The folder a folder's entry shows, which Forward
   *     brings back.
   */
  function pushEntry(to: number, folder?: string) {
    const state: unknown = history.state;
    history.pushState(
      {
        ...(isRecord(state) ? state : {}),
        [PANEL_STATE_KEY]: {id: historyId, depth: to, folder},
      },
      '',
    );
    depth = to;
  }

  /** One entry back; what it shows has been drawn already. */
  function stepBack() {
    depth -= 1;
    pendingBacks += 1;
    history.back();
  }

  function onPopState() {
    pendingBacks = Math.max(0, pendingBacks - 1);
    depth = entryDepth();
    if (leaving !== null) {
      // Down to the drawer's entry, whose place the address takes.
      if (pendingBacks) return;
      if (depth > 1) {
        stepBack();
        return;
      }
      const url = leaving;
      leaving = null;
      if (depth === 1) {
        depth = 0;
        folderEntry = false;
        replacing = true;
        location.replace(url);
      } else {
        location.assign(url);
      }
    } else if (depth === 0) {
      close();
    } else if (depth === 1 && folderEntry) {
      folderEntry = false;
      showFolder(null);
      announce('All pages');
    } else if (depth === 2 && !folderEntry) {
      // Forward, back into the folder Back came out of; one gone since is
      // stepped over, or the next Back would do nothing (final review
      // FR22).
      const mark = entryMark()?.folder;
      // A folder merged away since: the one it went into, as on opening.
      const id = typeof mark === 'string' ? resolveFolder(folders, mark) : null;
      if (id !== null) {
        folderEntry = true;
        filterInput.value = '';
        showFolder(id);
        announce(
          `${liveFolders.get(id)!.name}: ${countOf(partOf(id).length, 'page')}`,
        );
      } else {
        stepBack();
      }
    }
  }

  function navigate(url: string) {
    if (replacing) {
      location.replace(url);
      return;
    }
    if (depth === 0) {
      location.assign(url);
      return;
    }
    // A folder's entry, or a back still under way: back to the drawer's
    // own entry first, which the address then takes the place of; one
    // left under it would be a dead press of Back. Pressed twice before
    // that, the last press goes.
    leaving = url;
    if (pendingBacks) return;
    if (depth > 1) {
      stepBack();
      return;
    }
    leaving = null;
    depth = 0;
    folderEntry = false;
    replacing = true;
    location.replace(url);
  }

  /**
   * A plain tap on a link in the drawer (an option, Manage) navigates
   * like Enter does; new-tab clicks keep the browser's own handling.
   * @param event
   */
  function onDrawerLinkClick(event: MouseEvent) {
    const link =
      event.target instanceof Element
        ? event.target.closest<HTMLAnchorElement>('a[href]')
        : null;
    if (
      !link ||
      (depth === 0 && !replacing) ||
      event.defaultPrevented ||
      event.button !== 0 ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey ||
      event.altKey
    ) {
      return;
    }
    event.preventDefault();
    navigate(link.href);
  }

  /**
   * The option tapped or clicked takes the highlight, so it shows which
   * page is opening while it loads; a finger never moves the highlight on
   * its way, as a mouse does (user request, 2026-12-02).
   * @param event
   */
  function onOptionClick(event: MouseEvent) {
    const option =
      event.target instanceof Element
        ? event.target.closest<HTMLElement>('.pfp-option')
        : null;
    if (!option) return;
    const index = options.indexOf(option);
    select(index, false);
    const entry = shown[index];
    if (!entry || event.defaultPrevented) return;
    if (entry.kind === 'folder') {
      // Into it; a click that opens a tab is the browser's, to its list
      // page.
      if (isPlainClick(event)) {
        event.preventDefault();
        enterFolder(entry.folder.id);
      }
      return;
    }
    // A "New" option reads the page's new items as it opens them.
    if (!entry.marks) return;
    if (isPlainClick(event)) {
      event.preventDefault();
      go(index, false);
    } else if (event.button === 0) {
      void markNewItemsSeen(user, entry.page);
    }
  }

  /** A middle click opens a "New" option in a new tab: that reads it. */
  function onOptionAuxClick(event: MouseEvent) {
    const option =
      event.target instanceof Element
        ? event.target.closest<HTMLElement>('.pfp-option')
        : null;
    const entry = option ? shown[options.indexOf(option)] : undefined;
    if (entry?.kind === 'page' && entry.marks && event.button === 1) {
      void markNewItemsSeen(user, entry.page);
    }
  }

  /**
   * Before anything in the panel hears a press: the second half of a
   * double click or tap that changed the folder presses nothing; a press
   * elsewhere, or from the keyboard (detail 0), goes through.
   * @param event
   */
  function holdSecondPress(event: MouseEvent) {
    if (isSecondPress(event)) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    lastPress = {x: event.clientX, y: event.clientY, at: performance.now()};
  }

  /**
   * @param event A click.
   * @return Whether it is the second half of a double click or tap that
   *     changed the folder: soon after, at the same spot, not a key's.
   */
  function isSecondPress(event: MouseEvent): boolean {
    return (
      event.detail !== 0 &&
      movedFrom !== null &&
      performance.now() - movedAt < BACKDROP_GRACE_MS &&
      Math.abs(event.clientX - movedFrom.x) <= DOUBLE_PRESS_SLOP_PX &&
      Math.abs(event.clientY - movedFrom.y) <= DOUBLE_PRESS_SLOP_PX
    );
  }

  function onPointerMove(event: PointerEvent) {
    const {clientX: x, clientY: y} = event;
    if (lastPointer && lastPointer.x === x && lastPointer.y === y) return;
    lastPointer = {x, y};
    const option =
      event.target instanceof Element
        ? event.target.closest('.pfp-option')
        : null;
    if (option) select(options.indexOf(option as HTMLElement), false);
  }

  function onKeydown(event: KeyboardEvent) {
    // Keep Danbooru's shortcuts and our own hotkeys out of the popover.
    event.stopPropagation();
    // Enter also confirms an IME composition; that one is not ours.
    if (event.isComposing) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      close();
    } else if (event.key === 'Tab') {
      trapFocus(event, panel);
    } else if (event.target !== filterInput) {
      return;
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      moveSelection(event.key === 'ArrowDown' ? 1 : -1);
    } else if (
      (event.key === 'ArrowRight' || event.key === 'ArrowLeft') &&
      !event.shiftKey &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.altKey
    ) {
      // Into the folder picked, or out of the one on view while nothing
      // is typed; else the keys move in the text (F.6).
      // → goes into a folder only from the end of the text, where it
      // would not move the caret (final review FR23).
      const entry = shown[selected];
      const {value, selectionStart, selectionEnd} = filterInput;
      const atEnd =
        selectionStart === selectionEnd &&
        (selectionEnd === null || selectionEnd === value.length);
      if (event.key === 'ArrowRight' && entry?.kind === 'folder' && atEnd) {
        event.preventDefault();
        enterFolder(entry.folder.id);
      } else if (
        event.key === 'ArrowLeft' &&
        folderId !== null &&
        filterInput.value === ''
      ) {
        event.preventDefault();
        leaveFolder();
      }
    } else if (event.key === 'Enter') {
      event.preventDefault();
      // Held down on a folder, it would open the page it put first.
      if (event.repeat) return;
      go(selected, event.shiftKey);
    }
  }

  let stopFitting = () => {};
  let stopKeys = () => {};

  /**
   * @param options `leaveHistory` is true when the
   *     page is being left: the drawer's history entry stays as it is.
   */
  function close({leaveHistory = false}: {leaveHistory?: boolean} = {}) {
    // A swipe closes once its slide ends; Back may have closed it first.
    if (!isShown(overlay)) return;
    stopFitting();
    stopKeys();
    stateRefreshers.delete(refresh);
    syncArrivals.delete(checkArrivals);
    window.removeEventListener('popstate', onPopState);
    // A swipe stopped the opening slide (`animation: none`); the
    // closing one takes over from where the drawer is.
    panel.style.removeProperty('animation');
    hideOverlay(overlay);
    overlays.popoverClose = null;
    // Every entry of the drawer's still there: a back under way has
    // lowered the depth already.
    if (depth > 0 && !leaveHistory) history.go(-depth);
    depth = 0;
    folderEntry = false;
    leaving = null;
    if (returnFocus instanceof HTMLElement && returnFocus.isConnected) {
      returnFocus.focus({preventScroll: true});
    }
  }

  /** The list changed while the panel is open. */
  function refresh() {
    void load(true);
  }

  /** A sync brought pages in while the panel is open. */
  function checkArrivals() {
    void checkPageStates(user, undefined, 'unchecked');
  }

  setMessage('');
  showOrder();
  overlays.popoverClose = close;
  stateRefreshers.add(refresh);
  syncArrivals.add(checkArrivals);
  keepTouches(overlay);
  overlay.addEventListener('click', holdSecondPress, {capture: true});
  showOverlay(overlay, false);
  stopFitting = fitToVisualViewport(overlay);
  // Its keys stay its own when the focus has left it (final review R44).
  stopKeys = holdKeys(overlay, () => close());
  if (drawer) {
    // Still inside the tap that opened it: a history entry added without
    // a user gesture may be skipped by Back.
    pushEntry(1);
    window.addEventListener('popstate', onPopState);
    panel.addEventListener('click', onDrawerLinkClick);
    addSwipeToClose(panel, () => close());
  }
  (focusFilter ? filterInput : panel).focus({preventScroll: true});
  void load();
}

/**
 * Swiping the phone drawer back to the right closes it (Resolved 46).
 * The drawer follows the finger; let go past a third of its width, or
 * with a flick, and it slides out, otherwise it slides back. Up and down
 * stay the list's scroll (touch-action: pan-y), and a swipe starting in
 * the filter or the order picker is left to them.
 * @param panel
 * @param onClose
 */
function addSwipeToClose(panel: HTMLElement, onClose: () => void): void {
  let swipe: {
    id: number;
    x: number;
    y: number;
    t: number;
    dx: number;
    active: boolean;
  } | null = null;
  let leaving = false;
  let swallowClick = false;
  const settle = (transform: string, then?: () => void) => {
    panel.classList.add('pfp-drawer-settling');
    panel.style.transform = transform;
    setTimeout(
      () => {
        panel.classList.remove('pfp-drawer-settling');
        if (then) then();
      },
      prefersReducedMotion() ? 0 : DRAWER_SLIDE_MS,
    );
  };
  panel.addEventListener('pointerdown', event => {
    swallowClick = false;
    if (
      leaving ||
      event.pointerType === 'mouse' ||
      !event.isPrimary ||
      !(event.target instanceof Element) ||
      event.target.closest('input, select, textarea')
    ) {
      return;
    }
    swipe = {
      id: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      t: event.timeStamp,
      dx: 0,
      active: false,
    };
  });
  panel.addEventListener('pointermove', event => {
    if (!swipe || event.pointerId !== swipe.id) return;
    const dx = event.clientX - swipe.x;
    const dy = event.clientY - swipe.y;
    if (!swipe.active) {
      if (Math.abs(dx) < SWIPE_START_PX && Math.abs(dy) < SWIPE_START_PX) {
        return;
      }
      // Up, down or to the left: not a close.
      if (dx <= 0 || Math.abs(dy) > Math.abs(dx)) {
        swipe = null;
        return;
      }
      swipe.active = true;
      try {
        panel.setPointerCapture(event.pointerId);
      } catch {
        // The pointer is already gone; the moves still arrive here.
      }
      // The opening slide must not fight the finger.
      panel.style.animation = 'none';
    }
    swipe.dx = Math.max(0, dx);
    panel.style.transform = `translateX(${swipe.dx}px)`;
  });
  const end = (event: PointerEvent) => {
    if (!swipe || event.pointerId !== swipe.id) return;
    const {active, dx, t} = swipe;
    swipe = null;
    if (!active) return;
    swallowClick = true;
    const flick = dx / Math.max(1, event.timeStamp - t) >= SWIPE_FLICK_SPEED;
    if (
      event.type === 'pointerup' &&
      (dx >= panel.offsetWidth * SWIPE_CLOSE_SHARE || flick)
    ) {
      leaving = true;
      settle('translateX(100%)', onClose);
    } else {
      settle('');
    }
  };
  panel.addEventListener('pointerup', end);
  panel.addEventListener('pointercancel', end);
  // A swipe that ends over a link is not a tap on it.
  panel.addEventListener(
    'click',
    event => {
      if (!swallowClick) return;
      swallowClick = false;
      event.preventDefault();
      event.stopPropagation();
    },
    true,
  );
}
