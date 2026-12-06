// The list page's selection: row ticks, the select-all box, "Select all
// N" across list pages and removing the selected rows (task L; Resolved
// 32, 50, 54).
import {LOG_PREFIX} from '../../config';
import type {ActiveFolder} from '../../model/folder';
import {sortPages} from '../../model/order';
import type {ActiveRecord} from '../../model/record';
import {notifyPagesChanged} from '../../registry';
import {removePages} from '../../storage/pages';
import {askToConfirm} from '../../ui/confirm';
import {describeError, makeElement} from '../../ui/dom';
import {makeIcon, makeSelectBox} from '../../ui/icons';
import {countOf} from '../../ui/text';
import {showToast} from '../../ui/toast';
import {openExportDialog} from '../export';
import {
  moveToFolder,
  removeEntriesAsked,
  removeFolderAsked,
} from '../folder-actions';
import {removeSavedPage, showRemoved} from '../remove-page';
import {createRowMenu} from './row-menu';
import {createSlide} from './slide';
import {folderOfPage, isFolderEntry, tableRows} from './state';
import type {ListEntry, ListState} from './state';

/**
 * What in a row keeps its own click when Ctrl, ⌘ or Shift is held: links
 * (a new tab or window), buttons, the tick and the drag handle.
 */
const OWN_CLICKS = [
  'a',
  'button',
  'input',
  'select',
  'textarea',
  'label',
  'summary',
  '[role="button"]',
  '[contenteditable]',
  '.pfp-select-box',
  '.pfp-handle',
].join(', ');

/** On the list page while a key that makes a row's click tick is held. */
const TICK_KEYS_CLASS = 'pfp-tick-keys';

/** What the select-all box and its ▾ menu tick. */
type Kind = 'all' | 'pages' | 'folders';

/** The list's selection: its two lines, the row ticks and their sync. */
export interface Selection {
  /** The select-all line: box, count, bulk actions. */
  summary: HTMLElement;
  /** Under it: "Select all N", then "All N ... are selected". */
  banner: HTMLElement;
  /**
   * A render's matches: the count line's text, every match's id and the
   * ids going on view. Ticks out of view are dropped unless every match
   * is selected.
   */
  setMatches(countText: string, matchIds: string[], shownIds: string[]): void;
  /** A row's tick, in its select box: a page's, or a folder's. */
  makeTick(entry: ListEntry): HTMLElement;
  /** Syncs the ticks, the select-all box and the count line. */
  sync(): void;
  /**
   * @param id A page's id.
   * @return What a drag of its row carries (F-17): the selection, in the
   *     list's order, when it holds this page and other pages and no
   *     folder (a folder goes into no folder); else the page.
   */
  carried(id: string): string[];
  /** Unticks every page. */
  clear(): void;
  /** Whether a finger slides along the marks (slide.ts): no redraw. */
  isSliding(): boolean;
  /**
   * A row's click: with Ctrl (⌘ on a Mac) held it ticks or unticks the
   * row, with Shift the rows from the last one pressed, as a tick's
   * Shift+click does; on a link or a button, or with no key held, it does
   * nothing here (user request, 2026-12-06).
   * @param event
   * @param id The row's page or folder.
   */
  pressRow(event: MouseEvent, id: string): void;
  /**
   * A row's mousedown: where its click is to tick, the browser selects
   * no text (Shift) and no table cell (Firefox's Ctrl).
   */
  holdRowPress(event: MouseEvent): void;
  /**
   * Marks the list page while Ctrl, ⌘ or Shift is held (Alt not), so a
   * row under the mouse shows by its cursor that a click ticks it (user
   * request, 2026-12-06).
   * @param page The list page's element, which takes `TICK_KEYS_CLASS`.
   */
  followTickKeys(page: HTMLElement): void;
  /** Closes the menu of the bulk actions (⋯ on a phone). */
  closeMenu(): void;
}

/**
 * @param state
 * @return The selection's elements and handles.
 */
export function createSelection(
  state: ListState,
  {slideEnded}: {slideEnded: () => void},
): Selection {
  /**
   * Ids of the rows ticked for removal: rows on view, or every match
   * once "Select all N" is pressed, which the line above the table then
   * says, so nothing unseen is removed unannounced (Resolved 32, 54).
   */
  const selected = new Set<string>();
  /** The count line's text while nothing is selected. */
  let countText = '';
  // Selecting across list pages, as Gmail does (Resolved 54): ticking
  // the select-all box on one page of a longer list offers "Select all
  // N" (`offerAll`); pressing it fills `selected` with every row the
  // filter matches, on any page (`allMatching`). Unticking any row goes
  // back to this page's ticks, so no selection is ever out of sight
  // without the line above the table saying so.
  let allMatching = false;
  let offerAll = false;
  // What the box or its ▾ menu ticked (user request, 2026-12-05, as
  // Gmail's menu by its box): every row, the pages only or the folders
  // only; "Select all N" then takes every match of that kind.
  let kind: Kind = 'all';
  /** Ids of every row the filter matches, folders' too. */
  let matchIds: string[] = [];
  // Shift+click (F-18, as Gmail): the rows from the last tick pressed to
  // this one take this one's state. Only among the rows on view; a new
  // list page, filter, order or folder starts afresh.
  let anchorId: string | null = null;
  let viewKey = '';
  let shiftHeld = false;

  // A phone's slide along the round marks (F-19 a).
  const slide = createSlide(state, {
    active: () => selected.size > 0,
    isTicked: id => selected.has(id),
    set: setTicks,
    ended: slideEnded,
  });

  // Only the box itself selects: the line around it (the phone's "Select
  // all" and the count across the whole width) is no label, so a tap
  // meant for the list does not tick every row (user request, 2026-12-02).
  const selectAll = makeElement('input', {
    type: 'checkbox',
    className: 'pfp-select-all',
    'aria-label': 'Select all',
    onchange: () => {
      if (selectAll.checked) {
        selectKind('all');
      } else {
        clear();
      }
    },
  });
  // Beside the box where folders and pages share the rows on view: the
  // box ticks every row, the menu picks one kind (user request,
  // 2026-12-05).
  const kindMenu = createRowMenu();
  const kindButton = makeElement(
    'button',
    {
      type: 'button',
      className: 'pfp-icon-button pfp-select-kind',
      title: 'Select pages only or folders only',
      'aria-label': 'Select…',
      'aria-haspopup': 'menu',
      'aria-expanded': 'false',
      hidden: true,
      onclick: (event: Event) =>
        kindMenu.toggle(event.currentTarget as HTMLElement, () => {
          const item = (label: string, enabled: boolean, run: () => void) => ({
            label,
            enabled,
            run: () => {
              kindMenu.close({restoreFocus: true});
              run();
            },
          });
          // All and None are the box's own (user decision, 2026-12-05).
          return [
            item('Pages only', true, () => selectKind('pages')),
            item('Folders only', true, () => selectKind('folders')),
          ];
        }),
    },
    [makeIcon('chevron')],
  );
  // Desktop: "6 saved pages", then "2 saved pages selected". Phone
  // (Resolved 50): the count at the line's end, "2 / 6" while rows are
  // ticked. The words "Select all" stood by the box until v2.6.1: they
  // read as a button and were none (user request, 2026-12-06); the box
  // keeps the name for a screen reader.
  const countWide = makeElement('span', {className: 'pfp-count-wide'});
  const countNarrow = makeElement('span', {className: 'pfp-count-narrow'});
  const countLabel = makeElement('span', {className: 'pfp-summary-text'}, [
    countWide,
    countNarrow,
  ]);
  // A phone's line has room for three: Move… and Remove by their short
  // names (the full one is the button's name all the same), and ⋯ with
  // Export selected… and Clear, which a PC shows as buttons (F-15).
  const named = (wide: string, narrow: string) => [
    makeElement('span', {className: 'pfp-text-wide', text: wide}),
    makeElement('span', {className: 'pfp-text-narrow', text: narrow}),
  ];
  const moreMenu = createRowMenu();
  /** Unticks every row. */
  function clear() {
    selected.clear();
    allMatching = false;
    offerAll = false;
    updateSelection();
  }
  // With a folder ticked the pages cannot go into a folder (F-3); Export
  // and Remove take the folders' pages, Clear clears (user request,
  // 2026-12-05).
  const moveButton = makeElement(
    'button',
    {
      type: 'button',
      className: 'pfp-move-selected',
      'aria-label': 'Move to folder…',
      onclick: moveSelected,
    },
    named('Move to folder…', 'Move…'),
  );
  const bulkActions = makeElement('span', {className: 'pfp-bulk-actions'}, [
    moveButton,
    makeElement('button', {
      type: 'button',
      className: 'pfp-export-selected pfp-wide-only',
      text: 'Export selected…',
      onclick: exportSelected,
    }),
    makeElement(
      'button',
      {
        type: 'button',
        className: 'pfp-remove-selected button-outline-danger',
        'aria-label': 'Remove selected',
        onclick: removeSelected,
      },
      named('Remove selected', 'Remove'),
    ),
    makeElement('button', {
      type: 'button',
      className: 'pfp-clear-selection pfp-wide-only',
      text: 'Clear',
      onclick: clear,
    }),
    makeElement(
      'button',
      {
        type: 'button',
        className: 'pfp-icon-button pfp-bulk-more pfp-phone-only',
        title: 'More actions',
        'aria-label': 'More actions for the selection',
        'aria-haspopup': 'menu',
        'aria-expanded': 'false',
        onclick: (event: Event) =>
          moreMenu.toggle(event.currentTarget as HTMLElement, () => [
            {
              label: 'Export selected…',
              enabled: true,
              run: () => {
                moreMenu.close({restoreFocus: true});
                exportSelected();
              },
            },
            {
              label: 'Clear',
              enabled: true,
              run: () => {
                moreMenu.close();
                clear();
              },
            },
          ]),
      },
      [makeIcon('more')],
    ),
  ]);
  // Under the count line: "All 20 on this list page are selected. Select
  // all 37 matching saved pages", then "All 37 matching saved pages are
  // selected, on every list page."
  const selectEveryMatch = makeElement('button', {
    type: 'button',
    className: 'pfp-link-button',
    onclick: () => {
      selected.clear();
      for (const id of ofKind(matchIds, kind)) selected.add(id);
      allMatching = true;
      offerAll = false;
      updateSelection();
    },
  });
  const bannerText = makeElement('span');
  const selectBanner = makeElement(
    'p',
    {
      className: 'pfp-select-banner',
      hidden: true,
    },
    [bannerText, ' ', selectEveryMatch],
  );
  // Beside the select-all box, the count; with rows ticked it turns into
  // "N saved pages selected" and the bulk actions show.
  const summary = makeElement('div', {className: 'pfp-summary'}, [
    makeElement('span', {className: 'pfp-select-all-line'}, [
      makeSelectBox(selectAll),
      kindButton,
      countLabel,
    ]),
    bulkActions,
  ]);

  /**
   * @param text
   * @param ids
   * @param shownIds
   */
  function setMatches(text: string, ids: string[], shownIds: string[]) {
    countText = text;
    // Every match stays selected across turned pages and orders, until
    // the matches themselves change (a filter, a removal). Otherwise a
    // turned page, new filter or removal takes rows out of view, and
    // their ticks go with them.
    matchIds = ids;
    const key = JSON.stringify([
      state.pageNumber,
      state.query,
      state.staleOnly,
      state.newOnly,
      state.unfiledOnly,
      state.folderId,
      state.mode,
      state.dir,
    ]);
    if (key !== viewKey) anchorId = null;
    viewKey = key;
    const kindMatches = ofKind(matchIds, kind);
    if (
      allMatching &&
      (selected.size !== kindMatches.length ||
        !kindMatches.every(id => selected.has(id)))
    ) {
      allMatching = false;
    }
    if (!allMatching) {
      offerAll = false;
      const shown = new Set(shownIds);
      for (const id of selected) {
        if (!shown.has(id)) selected.delete(id);
      }
    }
  }

  /**
   * @param entry
   * @return The row's tick, in its select box.
   */
  function makeTick(entry: ListEntry): HTMLElement {
    const id = entry.id;
    const tick = makeElement('input', {
      type: 'checkbox',
      className: 'pfp-select',
      'aria-label': isFolderEntry(entry)
        ? `Select the folder "${entry.name}"`
        : `Select "${entry.title}"`,
      // Shift held down on the press would also extend the page's text
      // selection; the click, which ticks, still comes.
      onmousedown: (event: MouseEvent) => {
        if (event.shiftKey) event.preventDefault();
      },
      // Comes before change, which has no keys of its own.
      onclick: (event: MouseEvent) => {
        shiftHeld = event.shiftKey;
      },
      onchange: () => {
        const range = shiftHeld ? rangeTo(id) : [];
        shiftHeld = false;
        setTicks(
          new Map(
            (range.length ? range : [id]).map(each => [each, tick.checked]),
          ),
          id,
        );
      },
    });
    const box = makeSelectBox(tick);
    slide.attach(box, id);
    return box;
  }

  /**
   * @param event A click or a mousedown on a row.
   * @return What it ticks: the row, the rows from the last one pressed,
   *     or nothing (no Ctrl, ⌘ or Shift held; Alt held; another button;
   *     on a link, a button or the tick, which keep their own click:
   *     Ctrl+click on a title still opens a tab).
   */
  function rowPress(event: MouseEvent): 'one' | 'range' | null {
    if (event.button !== 0 || event.altKey || slide.isSliding()) return null;
    if (!event.shiftKey && !event.ctrlKey && !event.metaKey) return null;
    const target = event.target as Element | null;
    if (!target?.closest || target.closest(OWN_CLICKS)) return null;
    return event.shiftKey ? 'range' : 'one';
  }

  /**
   * @param event
   * @param id
   */
  function pressRow(event: MouseEvent, id: string) {
    const how = rowPress(event);
    if (!how) return;
    event.preventDefault();
    const ticked = !selected.has(id);
    const range = how === 'range' ? rangeTo(id) : [];
    setTicks(
      new Map((range.length ? range : [id]).map(each => [each, ticked])),
      id,
    );
  }

  /** @param event */
  function holdRowPress(event: MouseEvent) {
    if (rowPress(event)) event.preventDefault();
  }

  /** @param page */
  function followTickKeys(page: HTMLElement) {
    const follow = (event: KeyboardEvent | MouseEvent) =>
      page.classList.toggle(
        TICK_KEYS_CLASS,
        !event.altKey && (event.ctrlKey || event.metaKey || event.shiftKey),
      );
    document.addEventListener('keydown', follow, true);
    document.addEventListener('keyup', follow, true);
    // A key pressed while another window had the focus shows on the
    // first move over the list.
    page.addEventListener('mousemove', follow);
    window.addEventListener('blur', () =>
      page.classList.remove(TICK_KEYS_CLASS),
    );
  }

  /**
   * Ticks or unticks pages on view by hand (a tick, Shift+click, a slide).
   * @param ticks Each page with its state now.
   * @param last The row pressed last: where a Shift+click range starts.
   */
  function setTicks(ticks: ReadonlyMap<string, boolean>, last: string) {
    if (allMatching) {
      // Out of "every match": back to the ticks on this page, so
      // nothing out of sight stays selected (Resolved 54).
      allMatching = false;
      const visible = new Set(tableRows(state).map(tr => tr.dataset.id));
      for (const id of selected) {
        if (!visible.has(id)) selected.delete(id);
      }
    }
    offerAll = false;
    for (const [id, ticked] of ticks) {
      if (ticked) {
        selected.add(id);
      } else {
        selected.delete(id);
      }
    }
    anchorId = last;
    updateSelection();
  }

  /**
   * @param id The row just pressed with Shift.
   * @return The ids of the rows on view from the last row pressed to this
   *     one, both included; none when that row is not on view.
   */
  function rangeTo(id: string): string[] {
    const ids = tableRows(state).map(row => row.dataset.id!);
    const from = anchorId === null ? -1 : ids.indexOf(anchorId);
    const to = ids.indexOf(id);
    if (from < 0 || to < 0) return [];
    return ids.slice(Math.min(from, to), Math.max(from, to) + 1);
  }

  /**
   * Syncs the ticks, the select-all box and the count line with
   * `selected`.
   */
  function updateSelection() {
    const rows = tableRows(state);
    let onPage = 0;
    for (const row of rows) {
      const ticked = selected.has(row.dataset.id!);
      if (ticked) onPage++;
      row.classList.toggle('pfp-row-selected', ticked);
      row.querySelector<HTMLInputElement>('.pfp-select')!.checked = ticked;
    }
    const count = selected.size;
    const {folders, pages} = split(selected);
    moveButton.disabled = folders.length > 0;
    moveButton.title = folders.length
      ? 'A folder cannot go into a folder: tick pages only'
      : '';
    selectAll.disabled = rows.length === 0;
    selectAll.checked = onPage > 0 && onPage === rows.length;
    selectAll.indeterminate = onPage > 0 && onPage < rows.length;
    const onView = split(rows.map(row => row.dataset.id!));
    kindButton.hidden = !onView.folders.length || !onView.pages.length;
    if (kindButton.hidden) kindMenu.close();
    countWide.textContent = !count
      ? countText
      : `${allMatching ? 'All ' : ''}${entriesText(
          folders.length,
          pages.length,
          'saved page',
        )} selected`;
    countNarrow.textContent = !count
      ? countText
      : `${count.toLocaleString('en')} / ` +
        (allMatching
          ? ofKind(matchIds, kind).length
          : rows.length
        ).toLocaleString('en');
    bulkActions.hidden = count === 0;
    if (count === 0) moreMenu.close();
    summary.classList.toggle('pfp-has-selection', count > 0);
    // The round marks take a finger's slide (slide.ts).
    state.content.classList.toggle('pfp-selecting', count > 0);
    // The line that offers, then confirms, every match (Resolved 54).
    const what = state.query.trim() ? 'matching saved page' : 'saved page';
    const kindRows = ofKind(
      rows.map(row => row.dataset.id!),
      kind,
    );
    const kindMatches = ofKind(matchIds, kind);
    const matched = split(kindMatches);
    const offering =
      !allMatching &&
      offerAll &&
      kindRows.length > 0 &&
      onPage === kindRows.length &&
      kindRows.every(id => selected.has(id)) &&
      kindMatches.length > kindRows.length;
    selectBanner.hidden = !allMatching && !offering;
    selectEveryMatch.hidden = !offering;
    if (allMatching) {
      // prettier-ignore
      bannerText.textContent =
          `All ${entriesText(folders.length, pages.length, what)} are ` +
          'selected, on every list page.';
    } else if (offering) {
      bannerText.textContent =
        kind === 'all'
          ? `All ${rows.length} on this list page are selected.`
          : `All ${entriesText(
              kind === 'folders' ? kindRows.length : 0,
              kind === 'pages' ? kindRows.length : 0,
              'saved page',
            )} on this list page are selected.`;
      // prettier-ignore
      selectEveryMatch.textContent = `Select all ${entriesText(
          matched.folders.length,
          matched.pages.length,
          what,
        )}`;
    }
  }

  function clearSelection(): void {
    selected.clear();
    allMatching = false;
    offerAll = false;
  }

  /**
   * Ticks the rows on view of one kind, and only them; offers "Select all
   * N" for that kind when more match.
   * @param picked
   */
  function selectKind(picked: Kind) {
    kind = picked;
    allMatching = false;
    selected.clear();
    const onView = ofKind(
      tableRows(state).map(row => row.dataset.id!),
      picked,
    );
    for (const id of onView) selected.add(id);
    offerAll = ofKind(matchIds, picked).length > onView.length;
    updateSelection();
  }

  /**
   * @param ids
   * @param picked
   * @return Those of the kind, in their order.
   */
  function ofKind(ids: readonly string[], picked: Kind): string[] {
    if (picked === 'all') return [...ids];
    const {folders, pages} = split(ids);
    return picked === 'pages' ? pages : folders.map(folder => folder.id);
  }

  /** @return The selected entries' ids, in the list's order as shown. */
  function selectedInOrder(): string[] {
    return matchIds.filter(id => selected.has(id));
  }

  /**
   * @param ids
   * @return The live folders among them and the other ids, in their order.
   */
  function split(ids: Iterable<string>): {
    folders: ActiveFolder[];
    pages: string[];
  } {
    const byId = new Map(state.liveFolders.map(folder => [folder.id, folder]));
    const folders: ActiveFolder[] = [];
    const pages: string[] = [];
    for (const id of ids) {
      const folder = byId.get(id);
      if (folder) {
        folders.push(folder);
      } else {
        pages.push(id);
      }
    }
    return {folders, pages};
  }

  /**
   * @param folders
   * @param pages
   * @param noun What the pages are called.
   * @return "2 folders and 3 saved pages", or either alone.
   */
  function entriesText(folders: number, pages: number, noun: string) {
    if (!folders) return countOf(pages, noun);
    if (!pages) return countOf(folders, 'folder');
    return `${countOf(folders, 'folder')} and ${countOf(pages, noun)}`;
  }

  /**
   * @param id
   * @return The pages in a folder, in the order the list shows them
   *     when it is opened.
   */
  function pagesOf(id: string): ActiveRecord[] {
    return sortPages(
      state.pages.filter(page => folderOfPage(state, page) === id),
      state.mode,
      state.dir,
    );
  }

  /** Move to folder… for the selection (F-15, F-16); clears it once moved. */
  async function moveSelected() {
    const ids = selectedInOrder();
    if (!ids.length || split(ids).folders.length) return;
    const pages = state.pages.filter(page => selected.has(page.id));
    const places = new Set(pages.map(page => folderOfPage(state, page)));
    const moved = await moveToFolder({
      userId: state.user.id,
      ids,
      folders: [...state.folders.values()],
      // Not offered: the folder they are all in, if they are in one.
      from: places.size === 1 ? [...places][0] : undefined,
      what:
        ids.length === 1 && pages[0]
          ? pages[0].title
          : countOf(ids.length, 'saved page'),
    });
    if (moved) clearSelection();
  }

  /**
   * Export selected… (F-15): those pages, as Share takes them; a folder
   * ticked gives the pages in it, in its own order (user request,
   * 2026-12-05), never the folder.
   */
  function exportSelected() {
    const ticked = selectedInOrder();
    if (!ticked.length) return;
    const folders = new Set(split(ticked).folders.map(folder => folder.id));
    const ids = new Set<string>();
    for (const id of ticked) {
      if (folders.has(id)) {
        for (const page of pagesOf(id)) ids.add(page.id);
      } else {
        ids.add(id);
      }
    }
    if (!ids.size) {
      showToast('No saved pages in the folders ticked.', {error: true});
      return;
    }
    void openExportDialog(state.user, {only: [...ids]});
  }

  async function removeSelected() {
    const ids = [...selected];
    if (!ids.length) return;
    const {folders, pages} = split(ids);
    if (folders.length) {
      await removeWithFolders(folders, pages);
      return;
    }
    // One ticked is one removal: its title, "Don't ask again" and the
    // Settings switch, as from its row (user decision, 2026-12-04).
    const only = ids.length === 1 && state.pages.find(p => p.id === ids[0]);
    if (only) {
      if (await removeSavedPage(state.user.id, only)) clearSelection();
      return;
    }
    // Say how many are out of sight (Resolved 54).
    const visible = new Set(tableRows(state).map(row => row.dataset.id));
    const elsewhere = ids.filter(id => !visible.has(id)).length;
    const more = !elsewhere
      ? undefined
      : `${elsewhere.toLocaleString('en')} of them ` +
        `${elsewhere === 1 ? 'is' : 'are'} on ` +
        'other list pages.';
    // Several at once always ask, whatever "Ask before removing a page"
    // says (final review R41).
    const {confirmed} = await askToConfirm({
      text: `Remove ${countOf(ids.length, 'saved page')} from Favorite Pages?`,
      detail: more,
      confirm: 'Remove',
      danger: true,
    });
    if (!confirmed) return;
    try {
      const removal = await removePages(state.user.id, ids);
      showRemoved(
        state.user.id,
        removal,
        `Removed ${countOf(removal.pages.length, 'saved page')}.`,
      );
    } catch (err) {
      console.error(LOG_PREFIX, err);
      showToast(describeError(err), {error: true});
    }
    clearSelection();
    notifyPagesChanged();
  }

  /**
   * Remove selected with a folder ticked: one folder alone asks as its
   * own Remove does; else one question for all, which always asks.
   * @param folders
   * @param pageIds
   */
  async function removeWithFolders(folders: ActiveFolder[], pageIds: string[]) {
    const userId = state.user.id;
    const inside = new Set(folders.map(folder => folder.id));
    const held = (page: ActiveRecord) => {
      const folder = folderOfPage(state, page);
      return folder !== null && inside.has(folder);
    };
    const inFolders = state.pages.filter(held).length;
    if (folders.length === 1 && !pageIds.length) {
      if (await removeFolderAsked(userId, folders[0], inFolders)) {
        clearSelection();
      }
      return;
    }
    const others = state.pages.filter(
      page => selected.has(page.id) && !held(page),
    ).length;
    const visible = new Set(tableRows(state).map(row => row.dataset.id));
    const elsewhere = [...selected].filter(id => !visible.has(id)).length;
    if (
      await removeEntriesAsked(userId, folders, pageIds, {
        inFolders,
        others,
        elsewhere,
      })
    ) {
      clearSelection();
    }
  }

  return {
    summary,
    banner: selectBanner,
    setMatches,
    makeTick,
    isSliding: () => slide.isSliding(),
    pressRow,
    holdRowPress,
    followTickKeys,
    closeMenu: () => {
      moreMenu.close();
      kindMenu.close();
    },
    sync: updateSelection,
    carried: id =>
      selected.has(id) && selected.size > 1 && !split(selected).folders.length
        ? selectedInOrder()
        : [id],
    clear: () => {
      clearSelection();
      updateSelection();
    },
  };
}
