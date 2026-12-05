// The list page's selection: row ticks, the select-all box, "Select all
// N" across list pages and removing the selected rows (task L; Resolved
// 32, 50, 54).
import {LOG_PREFIX} from '../../config';
import type {ActiveRecord} from '../../model/record';
import {notifyPagesChanged} from '../../registry';
import {removePages} from '../../storage/pages';
import {askToConfirm} from '../../ui/confirm';
import {describeError, makeElement} from '../../ui/dom';
import {makeIcon, makeSelectBox} from '../../ui/icons';
import {countOf} from '../../ui/text';
import {showToast} from '../../ui/toast';
import {openExportDialog} from '../export';
import {moveToFolder} from '../folder-actions';
import {removeSavedPage, showRemoved} from '../remove-page';
import {createRowMenu} from './row-menu';
import {createSlide} from './slide';
import {folderOfPage, pageRows} from './state';
import type {ListState} from './state';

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
  /** A row's tick, in its select box. */
  makeTick(page: ActiveRecord): HTMLElement;
  /** Syncs the ticks, the select-all box and the count line. */
  sync(): void;
  /**
   * @param id A page's id.
   * @return What a drag of its row carries (F-17): the selection, in the
   *     list's order, when it holds this page and others; else the page.
   */
  carried(id: string): string[];
  /** Unticks every page. */
  clear(): void;
  /** Whether a finger slides along the marks (slide.ts): no redraw. */
  isSliding(): boolean;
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
  /** Ids of every row the filter matches. */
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
      allMatching = false;
      if (selectAll.checked) {
        for (const row of pageRows(state)) selected.add(row.dataset.id!);
        offerAll = matchIds.length > pageRows(state).length;
      } else {
        selected.clear();
        offerAll = false;
      }
      updateSelection();
    },
  });
  // Desktop: "6 saved pages", then "2 saved pages selected". Phone
  // (Resolved 50):
  // "Select all" by the box and the count at the line's end, "2 / 6"
  // while rows are ticked.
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
  const clear = () => {
    selected.clear();
    allMatching = false;
    offerAll = false;
    updateSelection();
  };
  const bulkActions = makeElement('span', {className: 'pfp-bulk-actions'}, [
    makeElement(
      'button',
      {
        type: 'button',
        className: 'pfp-move-selected',
        'aria-label': 'Move to folder…',
        onclick: moveSelected,
      },
      named('Move to folder…', 'Move…'),
    ),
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
        'aria-label': 'More actions for the selected pages',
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
      for (const id of matchIds) selected.add(id);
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
      makeElement('span', {
        className: 'pfp-select-all-text',
        text: 'Select all',
      }),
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
    if (
      allMatching &&
      (selected.size !== matchIds.length ||
        !matchIds.every(id => selected.has(id)))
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
   * @param page
   * @return The row's tick, in its select box.
   */
  function makeTick(page: ActiveRecord): HTMLElement {
    const tick = makeElement('input', {
      type: 'checkbox',
      className: 'pfp-select',
      'aria-label': `Select "${page.title}"`,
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
        const range = shiftHeld ? rangeTo(page.id) : [];
        shiftHeld = false;
        setTicks(
          new Map(
            (range.length ? range : [page.id]).map(id => [id, tick.checked]),
          ),
          page.id,
        );
      },
    });
    const box = makeSelectBox(tick);
    slide.attach(box, page.id);
    return box;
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
      const visible = new Set(pageRows(state).map(tr => tr.dataset.id));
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
    const ids = pageRows(state).map(row => row.dataset.id!);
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
    const rows = pageRows(state);
    let onPage = 0;
    for (const row of rows) {
      const ticked = selected.has(row.dataset.id!);
      if (ticked) onPage++;
      row.classList.toggle('pfp-row-selected', ticked);
      row.querySelector<HTMLInputElement>('.pfp-select')!.checked = ticked;
    }
    const count = selected.size;
    selectAll.disabled = rows.length === 0;
    selectAll.checked = onPage > 0 && onPage === rows.length;
    selectAll.indeterminate = onPage > 0 && onPage < rows.length;
    countWide.textContent = !count
      ? countText
      : `${allMatching ? 'All ' : ''}${countOf(count, 'saved page')} selected`;
    countNarrow.textContent = !count
      ? countText
      : `${count.toLocaleString('en')} / ` +
        (allMatching ? matchIds.length : rows.length).toLocaleString('en');
    bulkActions.hidden = count === 0;
    if (count === 0) moreMenu.close();
    summary.classList.toggle('pfp-has-selection', count > 0);
    // The round marks take a finger's slide (slide.ts).
    state.content.classList.toggle('pfp-selecting', count > 0);
    // The line that offers, then confirms, every match (Resolved 54).
    const what = state.query.trim() ? 'matching saved page' : 'saved page';
    const offering =
      !allMatching &&
      offerAll &&
      rows.length > 0 &&
      onPage === rows.length &&
      matchIds.length > rows.length;
    selectBanner.hidden = !allMatching && !offering;
    selectEveryMatch.hidden = !offering;
    if (allMatching) {
      // prettier-ignore
      bannerText.textContent =
          `All ${countOf(count, what)} are selected, on every list page.`;
    } else if (offering) {
      bannerText.textContent =
        `All ${rows.length} on this list page are ` + 'selected.';
      // prettier-ignore
      selectEveryMatch.textContent =
          `Select all ${countOf(matchIds.length, what)}`;
    }
  }

  function clearSelection(): void {
    selected.clear();
    allMatching = false;
    offerAll = false;
  }

  /** @return The selected pages' ids, in the list's order as shown. */
  function selectedInOrder(): string[] {
    return matchIds.filter(id => selected.has(id));
  }

  /** Move to folder… for the selection (F-15, F-16); clears it once moved. */
  async function moveSelected() {
    const ids = selectedInOrder();
    if (!ids.length) return;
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

  /** Export selected… (F-15): those pages, as Share takes them. */
  function exportSelected() {
    const ids = selectedInOrder();
    if (ids.length) void openExportDialog(state.user, {only: ids});
  }

  async function removeSelected() {
    const ids = [...selected];
    if (!ids.length) return;
    // One ticked is one removal: its title, "Don't ask again" and the
    // Settings switch, as from its row (user decision, 2026-12-04).
    const only = ids.length === 1 && state.pages.find(p => p.id === ids[0]);
    if (only) {
      if (await removeSavedPage(state.user.id, only)) clearSelection();
      return;
    }
    // Say how many are out of sight (Resolved 54).
    const visible = new Set(pageRows(state).map(row => row.dataset.id));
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

  return {
    summary,
    banner: selectBanner,
    setMatches,
    makeTick,
    isSliding: () => slide.isSliding(),
    closeMenu: () => moreMenu.close(),
    sync: updateSelection,
    carried: id =>
      selected.has(id) && selected.size > 1 ? selectedInOrder() : [id],
    clear: () => {
      clearSelection();
      updateSelection();
    },
  };
}
