// A list row's ⋯ menu (task L): moves to other list pages (Resolved 31),
// and on a phone Edit / Remove as well (Resolved 43). Small cards' memo
// popover (G.3) is the same kind of popup: one of the two is open at most.
import {isPinned} from '../../model/record';
import {makeElement} from '../../ui/dom';
import {makeIcon} from '../../ui/icons';
import {moveRequest, partBounds} from './move';
import type {MoveRequest} from './move';
import {layerOrder, pageOffset, pageSize} from './state';
import type {ListState} from './state';

/** Space between a row's ⋯ button and its menu. */
const MENU_GAP_PX = 4;

/** What a ⋯ menu entry does; a null entry is a separator. */
export interface RowAction {
  label: string;
  enabled: boolean;
  run: () => unknown;
}

/** A memo to show in its popover (G.3), and the buttons under it. */
export interface MemoView {
  /** The popover's name: whose memo it is. */
  label: string;
  text: string;
  actions: ReadonlyArray<RowAction & {icon: 'edit' | 'trash'}>;
}

/** The ⋯ menu of the list's rows; at most one is open. */
export interface RowMenu {
  /**
   * ⋯ pressed: closes the open menu; unless it was this button's, opens
   * this button's with `actions()` (nothing opens for an empty list).
   */
  toggle(button: HTMLElement, actions: () => Array<RowAction | null>): void;
  /**
   * A small card's memo button pressed (G.3): as toggle, with the memo
   * and its Edit and Remove in place of a menu (nothing opens for null).
   */
  toggleMemo(button: HTMLElement, memo: () => MemoView | null): void;
  close(options?: {restoreFocus?: boolean}): void;
  /** @return The open menu's button while the focus is in the menu. */
  focusedOpener(): HTMLElement | null;
}

/** @return The row menu: at most one is open at a time. */
export function createRowMenu(): RowMenu {
  // --- Row menu: moves to other list pages (Resolved 31), and on a phone
  // Edit / Remove as well (Resolved 43) ---
  // The ⋯ button opens a small menu in Danbooru's popup-menu style. It
  // sits on <body>, placed under the button, so the table cannot clip it.
  // Danbooru's own menu script only binds the buttons present at load,
  // so this one is ours.

  let rowMenu: {button: HTMLElement; menu: HTMLElement} | null = null;

  /**
   * @param options Focus goes back
   *     to the ⋯ button, for Esc and Tab.
   */
  function closeRowMenu({restoreFocus = false} = {}) {
    if (!rowMenu) return;
    const {button, menu} = rowMenu;
    rowMenu = null;
    menu.remove();
    button.setAttribute('aria-expanded', 'false');
    document.removeEventListener('pointerdown', onOutsidePointer, true);
    window.removeEventListener('resize', onMenuResize);
    if (restoreFocus && button.isConnected) button.focus();
  }

  /**
   * @param button
   * @param actions
   */
  function toggleRowMenu(
    button: HTMLElement,
    actions: () => Array<RowAction | null>,
  ) {
    const wasOpen = rowMenu !== null && rowMenu.button === button;
    closeRowMenu();
    if (!wasOpen) openRowMenu(button, actions());
  }

  /**
   * @param button
   * @param memo
   */
  function toggleMemo(button: HTMLElement, memo: () => MemoView | null) {
    const wasOpen = rowMenu !== null && rowMenu.button === button;
    closeRowMenu();
    const view = wasOpen ? null : memo();
    if (view) openMemo(button, view);
  }

  /**
   * The memo as it is written, its buttons small at the top right, icons
   * named by their labels (user requests, 2026-12-05, 2026-12-06). A
   * dialog that is not modal: the focus starts on its first button, Tab
   * goes round the text (so a long memo scrolls by the keyboard too) and
   * the buttons, Esc and a press outside close it. Tab stays inside, as
   * in the ⋯ menu: the popover sits on <body>, so the next stop after it
   * would be the page's end, far from its card; Esc is the way out.
   * @param button
   * @param view
   */
  function openMemo(button: HTMLElement, view: MemoView) {
    const text = makeElement('div', {
      id: 'pfp-memo-pop-text',
      className: 'pfp-memo-pop-text',
      // A stop of its own, so a long memo scrolls by the keyboard; named
      // as the memo for a screen reader that lands on it.
      role: 'document',
      'aria-label': 'Memo',
      tabindex: 0,
      text: view.text,
    });
    const pop = makeElement(
      'div',
      {
        className: 'pfp-menu pfp-memo-pop',
        role: 'dialog',
        'aria-label': view.label,
        'aria-describedby': text.id,
        tabindex: -1,
        onkeydown: onMemoKeydown,
      },
      [
        text,
        makeElement(
          'div',
          {className: 'pfp-memo-pop-actions'},
          view.actions.map(action =>
            makeElement(
              'button',
              {
                type: 'button',
                className: 'pfp-memo-pop-button',
                title: action.label,
                'aria-label': action.label,
                disabled: !action.enabled,
                onclick: action.run,
              },
              [makeIcon(action.icon)],
            ),
          ),
        ),
      ],
    );
    document.body.appendChild(pop);
    placeRowMenu(pop, button, 'start');
    rowMenu = {button, menu: pop};
    button.setAttribute('aria-expanded', 'true');
    document.addEventListener('pointerdown', onOutsidePointer, true);
    window.addEventListener('resize', onMenuResize);
    (memoButtons(pop)[0] || pop).focus();
  }

  /**
   * @param pop
   * @return The popover's enabled buttons.
   */
  function memoButtons(pop: Element): HTMLElement[] {
    return [
      ...pop.querySelectorAll<HTMLElement>(
        '.pfp-memo-pop-button:not(:disabled)',
      ),
    ];
  }

  /**
   * @param pop
   * @return What Tab goes round in the popover: its text, its buttons.
   */
  function memoStops(pop: Element): HTMLElement[] {
    const text = pop.querySelector<HTMLElement>('.pfp-memo-pop-text');
    return [...(text ? [text] : []), ...memoButtons(pop)];
  }

  function onMemoKeydown(event: KeyboardEvent) {
    // Keep Danbooru's shortcuts and ours out of it, as the menu does.
    event.stopPropagation();
    if (event.key === 'Escape') {
      event.preventDefault();
      closeRowMenu({restoreFocus: true});
    } else if (event.key === 'Tab') {
      event.preventDefault();
      const stops = memoStops(event.currentTarget as Element);
      if (!stops.length) return;
      const at = stops.indexOf(document.activeElement as HTMLElement);
      const step = event.shiftKey ? -1 : 1;
      const next = at < 0 ? (step > 0 ? 0 : -1) : at + step;
      stops[(next + stops.length) % stops.length].focus();
    }
  }

  /**
   * @param button
   * @param actions
   */
  function openRowMenu(button: HTMLElement, actions: Array<RowAction | null>) {
    if (!actions.length) return;
    const menu = makeElement(
      'div',
      {
        className: 'pfp-menu',
        role: 'menu',
        'aria-label': button.getAttribute('aria-label'),
        tabindex: -1,
        onkeydown: onMenuKeydown,
      },
      actions.map(action =>
        action
          ? makeElement('button', {
              type: 'button',
              className: 'pfp-menu-item',
              role: 'menuitem',
              disabled: !action.enabled,
              text: action.label,
              onclick: action.run,
            })
          : makeElement('div', {
              className: 'pfp-menu-separator',
              role: 'separator',
            }),
      ),
    );
    document.body.appendChild(menu);
    placeRowMenu(menu, button);
    rowMenu = {button, menu};
    button.setAttribute('aria-expanded', 'true');
    document.addEventListener('pointerdown', onOutsidePointer, true);
    window.addEventListener('resize', onMenuResize);
    (menuItems(menu)[0] || menu).focus();
  }

  /**
   * Under the button, right edges aligned (⋯ is the last thing in the
   * row); left edges aligned when that would leave the window (a status
   * chip under a title, B.6); above it when there is no room below. A
   * memo popover (G.3) is the other way round: its button starts a card.
   * @param menu
   * @param button
   * @param align The edge the two share, where the window has room.
   */
  function placeRowMenu(
    menu: HTMLElement,
    button: HTMLElement,
    align: 'start' | 'end' = 'end',
  ) {
    const anchor = button.getBoundingClientRect();
    const size = menu.getBoundingClientRect();
    const fitsBelow =
      anchor.bottom + MENU_GAP_PX + size.height <= window.innerHeight;
    const fitsAbove = anchor.top - MENU_GAP_PX - size.height >= 0;
    const top =
      !fitsBelow && fitsAbove
        ? anchor.top - MENU_GAP_PX - size.height
        : anchor.bottom + MENU_GAP_PX;
    const rightAligned = anchor.right - size.width;
    const room = document.documentElement.clientWidth - MENU_GAP_PX;
    const left = Math.max(
      MENU_GAP_PX,
      align === 'start'
        ? anchor.left + size.width <= room
          ? anchor.left
          : Math.min(rightAligned, room - size.width)
        : rightAligned >= MENU_GAP_PX
          ? rightAligned
          : anchor.left,
    );
    menu.style.top = `${top + window.scrollY}px`;
    menu.style.left = `${left + window.scrollX}px`;
  }

  /**
   * @param menu
   * @return The menu's enabled items.
   */
  function menuItems(menu: Element): HTMLElement[] {
    return [
      ...menu.querySelectorAll<HTMLElement>('.pfp-menu-item:not(:disabled)'),
    ];
  }

  function onMenuKeydown(event: KeyboardEvent) {
    // Keep Danbooru's shortcuts and ours (q, Shift+B, ...) out of it.
    event.stopPropagation();
    const items = menuItems(event.currentTarget as Element);
    const index = items.indexOf(document.activeElement as HTMLElement);
    const focusAt = (i: number) => {
      if (items.length) items[(i + items.length) % items.length].focus();
    };
    if (event.key === 'Escape' || event.key === 'Tab') {
      event.preventDefault();
      closeRowMenu({restoreFocus: true});
    } else if (event.key === 'ArrowDown') {
      event.preventDefault();
      focusAt(index + 1);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      focusAt(index < 0 ? -1 : index - 1);
    } else if (event.key === 'Home') {
      event.preventDefault();
      focusAt(0);
    } else if (event.key === 'End') {
      event.preventDefault();
      focusAt(-1);
    }
  }

  function onOutsidePointer(event: Event) {
    if (
      !rowMenu ||
      rowMenu.menu.contains(event.target as Node) ||
      rowMenu.button.contains(event.target as Node)
    ) {
      return;
    }
    closeRowMenu();
  }

  function onMenuResize() {
    closeRowMenu();
  }

  return {
    toggle: toggleRowMenu,
    toggleMemo,
    close: closeRowMenu,
    focusedOpener: () =>
      rowMenu && rowMenu.menu.contains(document.activeElement)
        ? rowMenu.button
        : null,
  };
}

/**
 * The ⋯ menu's moves for a row, as in Resolved 31, with one place up or
 * down first (final review R47: without a drag there was no small
 * step); null entries are separators.
 * @param state
 * @param id
 * @param send Runs a move: from, to and the toast text.
 */
export function moveActions(
  state: ListState,
  id: string,
  send: (request: MoveRequest, from: number, done: string) => unknown,
): Array<RowAction | null> {
  // The part on view: a folder's pages, or the top of the list (F-5).
  const ordered = layerOrder(state);
  const from = ordered.findIndex(page => page.id === id);
  if (from < 0) return [];
  // Moves stay within the row's part, pinned or not (Resolved 52).
  const {start, end} = partBounds(ordered, from);
  const offset = pageOffset(state);
  const action = (
    label: string,
    enabled: boolean,
    to: number,
    done: string,
  ): RowAction => ({
    label,
    enabled,
    run: () =>
      send(
        moveRequest(
          ordered.map(page => page.id),
          from,
          to,
        ),
        from,
        done,
      ),
  });
  // "of list": the whole list's ends, not this page's; under the
  // pinned pages for the rest.
  const part = isPinned(ordered[from]) ? 'pinned pages' : 'list';
  return [
    action('Move up', from > start, from - 1, 'Moved up.'),
    action('Move down', from < end, from + 1, 'Moved down.'),
    null,
    action(
      'Move to previous list page',
      offset - 1 >= start,
      offset - 1,
      `Moved to list page ${state.pageNumber - 1}.`,
    ),
    action(
      'Move to next list page',
      offset + pageSize() <= end,
      offset + pageSize(),
      `Moved to list page ${state.pageNumber + 1}.`,
    ),
    null,
    action(
      `Move to top of ${part}`,
      from > start,
      start,
      `Moved to the top of the ${part}.`,
    ),
    action(
      `Move to bottom of ${part}`,
      from < end,
      end,
      `Moved to the bottom of the ${part}.`,
    ),
  ];
}
