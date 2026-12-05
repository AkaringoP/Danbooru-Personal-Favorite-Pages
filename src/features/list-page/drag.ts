// Moving list rows with the pointer (task L; PLAN D8-2, D8-3, Resolved
// 22, 59), and dropping pages on folders (feature F, F.5d).
import {SWIPE_START_PX} from '../../config';
import {foldersInOrder} from '../../model/folder';
import {isMobileLayout, makeElement, prefersReducedMotion} from '../../ui/dom';
import {makeIcon} from '../../ui/icons';
import {countOf} from '../../ui/text';
import {
  DROP_CANDIDATE,
  type DropTarget,
  fitStrip,
  makePill,
  makeStrip,
  markTarget,
  setPillWhere,
  STRIP_CHIPS_MAX,
  stripFolders,
  zoneOf,
} from './drop';
import {moveRequest} from './move';
import type {MoveRequest} from './move';
import {FOLDER_ROW, tableRows} from './state';
import type {ListState} from './state';

/** Distance from the viewport edge that scrolls the page while dragging. */
const DRAG_EDGE_PX = 48;
const DRAG_SCROLL_PX = 12;
/**
 * How long a finger or pen rests on ≡ before its row lifts. Moving sooner
 * scrolls the page instead, so a swipe that happens to start on ≡ is not a
 * drag (user request, 2026-12-02). The mouse drags at once.
 */
const DRAG_HOLD_MS = 250;
/** A little longer than the 150ms slide transition in styles.css. */
const SETTLE_MS = 170;
/** How far the pill sits from a mouse pointer, right and down (F-20). */
const PILL_MOUSE_X = 16;
const PILL_MOUSE_Y = 8;
/** How far it sits above a finger, which would hide it (F-20). */
const PILL_FINGER_GAP = 16;
/** The pill keeps this far from the window's edges: its stack and count
 * stand out of it by 9px (styles.css). */
const PILL_MARGIN = 12;
/** The other pages carried fly to the pill (F-20; none with less motion). */
const GATHER_MS = 200;
/**
 * A card over a folder's card shrinks to this about its centre, as if
 * going in, so the folder's name shows round it (final review GR1).
 */
const FILING_SCALE = 0.5;

/** Where a row sits, in page coordinates, when its move starts. */
interface Slot {
  row: HTMLElement;
  left: number;
  top: number;
  width: number;
  height: number;
}

/** How far a row is slid from its place. */
interface Offset {
  x: number;
  y: number;
}

/** A row being moved: where every row sits, and where this one goes. */
interface MoveStart {
  row: HTMLElement;
  slots: Slot[];
  /** Each row's place among the slots. */
  index: Map<HTMLElement, number>;
  from: number;
  to: number;
  /** The `to` the neighbours' slides were last written for. */
  laidTo: number;
  min: number;
  max: number;
  /**
   * Cards (feature G, G.2): the rows lie in a grid, read line by line,
   * and slide in two dimensions; otherwise one under another.
   */
  grid: boolean;
}

/** Somewhere pages can be dropped, and what a drop there does. */
interface Aim {
  element: HTMLElement;
  drop: DropTarget;
  /** Said in the pill and to screen readers. */
  where: string;
  /**
   * A folder's card (G.2): the card keeps following the pointer over it,
   * at half its size (FILING_SCALE), rather than wait in its gap; what is
   * over the folder is the card, not the pointer at its corner.
   */
  follow?: boolean;
}

/** What the drag is over now: an Aim, marked. */
interface Target extends Aim {
  unmark: () => void;
}

/** A row lifted by the pointer (see startDrag). */
interface Move extends MoveStart {
  dragging: boolean;
  pointerId: number;
  /** A mouse; otherwise a finger or a pen, which the pill keeps above. */
  mouse: boolean;
  startX: number;
  startY: number;
  x: number;
  y: number;
  frame: number;
  /** The pages it carries: the row's, or the selection's (F-17). */
  ids: string[];
  /** Folders can take it: a page's row, while the account has folders. */
  filing: boolean;
  /** Several pages: into a folder only, never between rows (F-17). */
  several: boolean;
  /** What it may drop on besides the strip's chips (DROP_CANDIDATE). */
  candidates: HTMLElement[];
  /** The other rows on view it carries, faded while it moves. */
  carriedRows: HTMLElement[];
  target: Target | null;
  /**
   * Above or below the list's rows, over no folder: the row waits at home
   * and the pill follows; a drop there moves nothing (user request,
   * 2026-12-05: the lifted row covered the path it was taken to).
   */
  outside: boolean;
  pill: HTMLElement | null;
  strip: HTMLElement | null;
}

/** What the drag asks of the list. */
export interface DragHooks {
  /** Saves a move in the list, named by ids. */
  commit(request: MoveRequest): Promise<boolean>;
  /**
   * @param id A page's id.
   * @return The pages its ≡ carries, in the list's order: the selection
   *     when it holds this page and others (F-17), else this page.
   */
  carried(id: string): string[];
  /** Moves pages dropped on a folder, or asks where with the picker. */
  drop(ids: string[], target: DropTarget): void;
  /**
   * A drag has ended, after `commit` or `drop` was called if either was:
   * a redraw held back meanwhile may run.
   */
  idle(): void;
}

/** The pointer drag of the list's rows. */
export interface RowDrag {
  /** A row's ≡ (see makeRow's comments, moved here). */
  makeHandle(row: HTMLElement, title: string): HTMLElement;
  /** Whether a row is lifted or settling: no redraw meanwhile. */
  isMoving(): boolean;
  /** Where a drag of pages tells screen readers what it does. */
  status: HTMLElement;
}

/**
 * @param state
 * @param hooks
 * @return The pointer drag of the list's rows.
 */
export function createRowDrag(state: ListState, hooks: DragHooks): RowDrag {
  /** Row drag in progress; null when none. */
  let move: Move | null = null;
  /** The rows' titles, from their handles. */
  const titles = new WeakMap<HTMLElement, string>();
  const status = makeElement('div', {
    className: 'pfp-live',
    role: 'status',
    'aria-live': 'polite',
  });
  /** A finger resting on ≡ until DRAG_HOLD_MS lifts its row; or null. */
  let hold: {
    pointerId: number;
    x: number;
    y: number;
    timer: ReturnType<typeof setTimeout>;
  } | null = null;

  /**
   * @param row
   * @param title
   * @return The row's ≡.
   */
  function makeHandle(row: HTMLElement, title: string): HTMLElement {
    titles.set(row, title);
    // Bars at the row's right end, next to ⋯ (Resolved 50), for dragging
    // only: out of the Tab order, as no key works on it (Resolved 59).
    const handle = makeElement(
      'button',
      {
        type: 'button',
        className: 'pfp-handle',
        tabindex: -1,
        title: 'Drag to move',
        'aria-label': `Drag to move "${title}"`,
        onpointerdown: (event: PointerEvent) => onHandleDown(event, row),
        // A finger resting still may otherwise get the browser's menu.
        oncontextmenu: (event: Event) => {
          if (hold || move) event.preventDefault();
        },
      },
      [makeIcon('lines')],
    );
    // Once the row has lifted, the finger's moves drag it instead of
    // scrolling the page (≡ lets vertical swipes scroll: pan-y).
    handle.addEventListener(
      'touchmove',
      event => {
        if (move && move.dragging) event.preventDefault();
      },
      {passive: false},
    );
    return handle;
  }

  // --- Moving rows (PLAN D8-2, D8-3, Resolved 22) ---
  // A move lifts the row and slides it with transforms only; the DOM
  // order stays put until the row has settled into its gap, and then
  // changes in the same frame the transforms are cleared, so nothing
  // jumps. Row positions are taken once, in page coordinates, so they
  // stay valid while the page auto-scrolls.

  /**
   * Lifts `row` and records where every row sits.
   * @param row
   * @return The move: row, slots, from, to.
   */
  function beginMove(row: HTMLElement): MoveStart {
    const rows = tableRows(state);
    const {scrollX, scrollY} = window;
    const slots = rows.map(candidate => {
      const rect = candidate.getBoundingClientRect();
      return {
        row: candidate,
        left: rect.left + scrollX,
        top: rect.top + scrollY,
        width: rect.width,
        height: rect.height,
      };
    });
    const table = state.content.querySelector('table');
    if (table) table.classList.add('pfp-table-sorting');
    row.classList.add('pfp-row-dragging');
    const from = rows.indexOf(row);
    // The rows of its own part (pinned or not) it may move among.
    const pinned = row.classList.contains('pfp-row-pinned');
    const own = rows.map(
      candidate => candidate.classList.contains('pfp-row-pinned') === pinned,
    );
    return {
      row,
      slots,
      index: new Map(rows.map((candidate, i) => [candidate, i])),
      from,
      to: from,
      laidTo: from,
      min: own.indexOf(true),
      max: own.lastIndexOf(true),
      // A phone shows cards one under another whatever was picked.
      grid: state.layout !== 'table' && !isMobileLayout(),
    };
  }

  /**
   * Slides the neighbours to open a gap at `move.to`.
   * @param move
   * @return Offset that puts the moved row into the gap.
   */
  function layoutMove(move: MoveStart): Offset {
    const self = move.slots[move.from];
    // Only the rows between the old gap and the new one change: none
    // while the gap stays (GR10: every row was written on every move).
    if (move.laidTo !== move.to) {
      const low = Math.min(move.laidTo, move.to, move.from);
      const high = Math.max(move.laidTo, move.to, move.from);
      for (let i = low; i <= high; i++) {
        if (i !== move.from) {
          move.slots[i].row.style.transform = transformOf(shiftOf(move, i));
        }
      }
      move.laidTo = move.to;
    }
    const target = move.slots[move.to];
    if (move.grid) {
      return {x: target.left - self.left, y: target.top - self.top};
    }
    const top =
      move.to > move.from
        ? target.top + target.height - self.height
        : target.top;
    return {x: 0, y: top - self.top};
  }

  /**
   * @param move
   * @param i A row's place.
   * @return How far the row at `i` stands aside for the gap at `move.to`.
   *     In a list, by the moved row's height; in a grid, each card
   *     between takes the place next to its own, on the line above or
   *     below at a line's end.
   */
  function shiftOf(move: MoveStart, i: number): Offset {
    const step =
      move.from < i && i <= move.to
        ? -1
        : move.to <= i && i < move.from
          ? 1
          : 0;
    if (!step) return {x: 0, y: 0};
    if (!move.grid) return {x: 0, y: step * move.slots[move.from].height};
    const own = move.slots[i];
    const next = move.slots[i + step];
    return {x: next.left - own.left, y: next.top - own.top};
  }

  /**
   * @param offset
   * @return The transform that slides a row by `offset`; a list's rows
   *     only ever slide up or down.
   */
  function transformOf({x, y}: Offset): string {
    if (!x && !y) return '';
    return x ? `translate(${x}px, ${y}px)` : `translateY(${y}px)`;
  }

  /**
   * Animates the moved row into its gap (or home, when `to` equals
   * `from`), then commits the DOM order.
   * @param move
   * @param onDone
   */
  function settleMove(move: MoveStart, onDone: () => void) {
    const offset = layoutMove(move);
    move.row.classList.add('pfp-row-settling');
    move.row.style.transform = transformOf(offset);
    setTimeout(
      () => {
        finishMove(move);
        onDone();
      },
      prefersReducedMotion() ? 0 : SETTLE_MS,
    );
  }

  function finishMove(move: MoveStart) {
    // Dropping the transition class first means clearing the transforms
    // below cannot animate.
    const table = state.content.querySelector('table');
    if (table) table.classList.remove('pfp-table-sorting');
    for (const {row} of move.slots) row.style.transform = '';
    move.row.classList.remove(
      'pfp-row-dragging',
      'pfp-row-settling',
      'pfp-row-lifted',
      'pfp-row-placeholder',
      'pfp-row-filing',
    );
    if (move.to !== move.from && move.row.isConnected) {
      const rows = move.slots.map(({row}) => row);
      rows.splice(move.from, 1);
      rows.splice(move.to, 0, move.row);
      move.row.parentNode!.append(...rows);
    }
  }

  // Pointer Events cover mouse, touch and pen with one code path. The
  // mouse lifts a row as soon as ≡ is pressed. A finger or pen must rest
  // on ≡ for DRAG_HOLD_MS first: ≡ lets vertical swipes scroll the page
  // (touch-action: pan-y), so one that moves sooner, or that the browser
  // takes for a scroll (pointercancel), is left to scroll; once the row
  // has lifted, ≡'s touchmove listener keeps the page still. The lifted
  // row follows the pointer; the gap opens where its centre has passed a
  // neighbour's midpoint. Dragging is the only way to move a row a place
  // or two; the arrow keys on the handle were dropped as too many steps to
  // reach (Resolved 59), and the ⋯ menu takes rows to other list pages or
  // to either end.

  /**
   * @param event A press on ≡.
   * @param row
   */
  function onHandleDown(event: PointerEvent, row: HTMLElement) {
    if (move || state.committing || hold || event.button !== 0) return;
    const handle = event.currentTarget as Element;
    if (event.pointerType === 'mouse') {
      event.preventDefault();
      startDrag(row, handle, event.pointerId, event.clientX, event.clientY);
      return;
    }
    hold = {
      pointerId: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      timer: setTimeout(() => {
        const {pointerId, x, y} = hold!;
        endHold();
        startDrag(row, handle, pointerId, x, y, false);
        if (move && move.row === row) signalLift(row, !move.several);
      }, DRAG_HOLD_MS),
    };
    document.addEventListener('pointermove', onHoldMove);
    document.addEventListener('pointerup', endHold);
    document.addEventListener('pointercancel', endHold);
  }

  /**
   * Tells the finger the row it rests on now moves: the row pops and is
   * ringed until let go (pfp-row-lifted in styles.css), and phones that
   * can buzz once, as the navbar's quick save does (user request,
   * 2026-12-04: nothing showed when the wait was over).
   * @param row
   */
  function signalLift(row: HTMLElement, ring: boolean) {
    // Several pages: the row is a faded placeholder already, which the
    // ring's keyframes would light up.
    if (ring) row.classList.add('pfp-row-lifted');
    if (navigator.vibrate) navigator.vibrate(30);
  }

  /** A finger that wanders off ≡ before the row lifts is scrolling. */
  function onHoldMove(event: PointerEvent) {
    if (!hold || event.pointerId !== hold.pointerId) return;
    if (
      Math.hypot(event.clientX - hold.x, event.clientY - hold.y) >
      SWIPE_START_PX
    ) {
      endHold();
      return;
    }
    hold.y = event.clientY;
  }

  /** Lets go of a waiting hold: lifted, released early, or scrolling. */
  function endHold() {
    if (!hold) return;
    clearTimeout(hold.timer);
    hold = null;
    document.removeEventListener('pointermove', onHoldMove);
    document.removeEventListener('pointerup', endHold);
    document.removeEventListener('pointercancel', endHold);
  }

  /**
   * Lifts `row`. Drags stay within the list page shown; a page may also
   * go into a folder (F-11).
   * @param row
   * @param handle Its ≡, which takes the pointer.
   * @param pointerId
   * @param clientX Where the pointer is now.
   * @param clientY
   * @param mouse A mouse, not a finger or a pen.
   */
  function startDrag(
    row: HTMLElement,
    handle: Element,
    pointerId: number,
    clientX: number,
    clientY: number,
    mouse = true,
  ) {
    if (move || state.committing || !row.isConnected) return;
    try {
      handle.setPointerCapture(pointerId);
    } catch {
      // Not supported: the document listeners below still see the moves.
    }
    // A folder never goes into another (F-3), and with no folder there is
    // nowhere to drop: those drags only move a row in the list, as ever.
    const filing =
      !row.classList.contains(FOLDER_ROW) && state.liveFolders.length > 0;
    const id = row.dataset.id!;
    const ids = filing ? hooks.carried(id) : [id];
    // The fields Move adds to MoveStart are set right below.
    move = beginMove(row) as Move;
    Object.assign(move, {
      dragging: true,
      pointerId,
      mouse,
      startX: clientX + window.scrollX,
      startY: clientY + window.scrollY,
      x: clientX,
      y: clientY,
      frame: 0,
      ids: ids.includes(id) ? ids : [id],
      filing,
      several: filing && ids.length > 1 && ids.includes(id),
      candidates: [],
      carriedRows: [],
      target: null,
      outside: false,
      pill: null,
      strip: null,
    });
    if (filing) showDropLook(move!);
    document.addEventListener('pointermove', onDragMove);
    document.addEventListener('pointerup', onDragEnd);
    document.addEventListener('pointercancel', cancelDrag);
    document.addEventListener('keydown', onDragKeydown, true);
    move!.frame = requestAnimationFrame(autoScroll);
  }

  // --- Dropping pages on folders (feature F, F.5d; F-11, F-17, F-20) ---
  // A page's row lifted while the account has folders shows where it can
  // go: the folders' rows (or, in a folder, the path's top) get a dashed
  // ring, and a strip of folders slides in at the top of the window. Over
  // a folder's row's middle half, a chip or the path's top, the row waits
  // as a faded placeholder in its gap and a pill follows the pointer with
  // where a drop goes; elsewhere one page moves in the list as ever.
  // Several pages (the selection's) go into folders only: the pill, a
  // stack with their count, follows the pointer from the start. Where the
  // pointer is is worked out from the rows' places, not hit testing, so
  // the slides and the transforms never get in the way.

  /**
   * Marks the folders, shows the strip, and for several pages the pill.
   * @param move
   */
  function showDropLook(move: Move) {
    move.candidates = tableRows(state).filter(candidate =>
      candidate.classList.contains(FOLDER_ROW),
    );
    const top = pathTop();
    if (top) move.candidates.push(top);
    for (const candidate of move.candidates) {
      candidate.classList.add(DROP_CANDIDATE);
    }
    const live = foldersInOrder(state.liveFolders);
    const {chips, others} = stripFolders(
      live,
      state.recentFolders,
      state.folderId,
      STRIP_CHIPS_MAX,
    );
    move.strip = makeStrip({
      chips,
      others,
      inFolder: state.folderId !== null,
      recent: chips.some(folder => state.recentFolders.includes(folder.id)),
    });
    document.body.append(move.strip);
    fitStrip(move.strip, isMobileLayout() ? 2 : 1);
    const title = titles.get(move.row) ?? '';
    move.pill = makePill(title, move.ids.length);
    move.pill.hidden = true;
    document.body.append(move.pill);
    if (move.several) {
      move.row.classList.add('pfp-row-placeholder');
      const rows = tableRows(state);
      move.carriedRows = rows.filter(
        candidate =>
          candidate !== move.row && move.ids.includes(candidate.dataset.id!),
      );
      for (const carried of move.carriedRows) {
        carried.classList.add('pfp-row-carried');
      }
      showPill(move);
      gather(move);
      announce(
        `Moving ${countOf(move.ids.length, 'saved page')}. ` +
          'Drop them on a folder.',
      );
    } else {
      announce(`Moving "${title}".`);
    }
  }

  /** @return The path's top, which takes pages out of the folder on view. */
  function pathTop(): HTMLElement | null {
    if (state.folderId === null) return null;
    return document.querySelector<HTMLElement>('.pfp-page .pfp-path-top');
  }

  /**
   * @param move
   * @return What the pointer is over that pages can be dropped on.
   */
  function aimAt(move: Move): Aim | null {
    const {x, y} = move;
    const inside = (rect: DOMRect) =>
      x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom;
    if (isOnStrip(move)) {
      // A chip, or nothing: the rows under the strip are out of sight.
      for (const chip of move.strip!.querySelectorAll<HTMLElement>(
        '.pfp-drop-chip',
      )) {
        if (inside(chip.getBoundingClientRect())) return chipAim(chip);
      }
      return null;
    }
    for (const candidate of move.candidates) {
      if (!candidate.classList.contains(FOLDER_ROW)) {
        if (inside(candidate.getBoundingClientRect())) {
          return {
            element: candidate,
            drop: {folder: null},
            where: 'Move out to Unfiled',
          };
        }
        continue;
      }
      const i = move.index.get(candidate);
      if (i === undefined) continue;
      const slot = move.slots[i];
      const name = titles.get(candidate) ?? '';
      const into: Aim = {
        element: candidate,
        drop: {folder: candidate.dataset.id!},
        where: `Move into ${name}`,
      };
      if (move.grid && !move.several) {
        // A card is over a folder's card when its centre is in the middle
        // of the folder's own place, which the folder keeps meanwhile
        // (trackPointer): the pointer is at the card's corner, and a
        // folder judged by it ran from the card (final review GR1).
        if (cardZone(slot, centreOf(move)) === 'into') {
          return {...into, follow: true};
        }
        continue;
      }
      // Where the row stands for the gap, not where its slide is now.
      const shift = shiftOf(move, i);
      const left = slot.left + shift.x - window.scrollX;
      const top = slot.top + shift.y - window.scrollY;
      if (x < left || x > left + slot.width) continue;
      const over = move.several
        ? y >= top && y < top + slot.height
        : zoneOf(top, slot.height, y) === 'into';
      if (over) return into;
    }
    return null;
  }

  /**
   * @param move
   * @return Where the moved card's centre is, in page coordinates.
   */
  function centreOf(move: Move): Offset {
    const self = move.slots[move.from];
    const offset = pointerOffset(move);
    return {
      x: self.left + self.width / 2 + offset.x,
      y: self.top + self.height / 2 + offset.y,
    };
  }

  /**
   * @param move
   * @return How far the pointer has gone since the row lifted.
   */
  function pointerOffset(move: Move): Offset {
    return {
      x: move.x + window.scrollX - move.startX,
      y: move.y + window.scrollY - move.startY,
    };
  }

  /**
   * A card's place in two dimensions, as zoneOf is a row's in one: its
   * middle half both ways is into it; the rest is before it when nearer
   * its top left corner, else after it. A point off the card counts by
   * the side it lies on.
   * @param slot
   * @param point In page coordinates.
   * @return Where on the card the point is.
   */
  function cardZone(slot: Slot, point: Offset): 'before' | 'into' | 'after' {
    const u = (point.x - slot.left) / slot.width;
    const v = (point.y - slot.top) / slot.height;
    if (u >= 0.25 && u <= 0.75 && v >= 0.25 && v <= 0.75) return 'into';
    return u + v < 1 ? 'before' : 'after';
  }

  /**
   * @param move
   * @return Whether the pointer is over the strip of folders.
   */
  function isOnStrip(move: Move): boolean {
    const strip = move.strip?.getBoundingClientRect();
    return (
      strip !== undefined &&
      strip.height > 0 &&
      move.x >= strip.left &&
      move.x <= strip.right &&
      move.y >= strip.top &&
      move.y <= strip.bottom
    );
  }

  /**
   * @param chip
   * @return What a drop on a chip of the strip does.
   */
  function chipAim(chip: HTMLElement): Aim {
    if (chip.dataset.other !== undefined) {
      return {element: chip, drop: {other: true}, where: 'Pick a folder…'};
    }
    const folder = chip.dataset.folder || null;
    const name = chip.querySelector('.pfp-drop-name')?.textContent ?? '';
    return {
      element: chip,
      drop: {folder},
      where: folder === null ? 'Move out to Unfiled' : `Move into ${name}`,
    };
  }

  /**
   * Marks what the pointer is over now, if it changed.
   * @param move
   * @param next
   */
  function aim(move: Move, next: Aim | null) {
    if (move.target?.element === next?.element) return;
    move.target?.unmark();
    move.target = next ? {...next, unmark: markTarget(next.element)} : null;
    const follow = move.target?.follow === true;
    move.row.classList.toggle(
      'pfp-row-placeholder',
      move.several || (move.target !== null && !follow) || move.outside,
    );
    move.row.classList.toggle('pfp-row-filing', follow);
    if (move.target || move.several || move.outside) {
      showPill(move);
    } else if (move.pill) {
      move.pill.hidden = true;
    }
    if (move.target) {
      announce(move.target.where);
    } else {
      announce(move.several ? 'Drop them on a folder.' : 'Not over a folder.');
    }
  }

  /**
   * @param move
   * @return Whether the pointer is above or below the list's rows, where
   *     a row has no place to go; a card's centre, which its place
   *     follows (final review GR2: a tall card laid on the last line had
   *     the pointer at its corner below the list, and did not move).
   */
  function isOutsideList(move: Move): boolean {
    const body = move.row.parentElement?.getBoundingClientRect();
    if (body === undefined) return false;
    const y = move.grid ? centreOf(move).y - window.scrollY : move.y;
    return y < body.top || y > body.bottom;
  }

  /**
   * Out of the list, the row goes home as a faded placeholder and the
   * pill takes its place under the pointer; back in, the row follows the
   * pointer again.
   * @param move
   * @param outside
   */
  function setOutside(move: Move, outside: boolean) {
    if (move.outside === outside) return;
    move.outside = outside;
    if (move.target || move.several) return;
    move.row.classList.toggle('pfp-row-placeholder', outside);
    if (outside) {
      showPill(move);
      announce('Out of the list: drop on a folder, or nothing moves.');
    } else if (move.pill) {
      move.pill.hidden = true;
      announce('Back in the list.');
    }
  }

  /**
   * Shows the pill where the pointer is, saying where a drop goes.
   * @param move
   */
  function showPill(move: Move) {
    const pill = move.pill;
    if (!pill) return;
    setPillWhere(
      pill,
      move.target ? move.target.where : 'Drop on a folder',
      move.target !== null,
    );
    pill.hidden = false;
    placePill(move);
  }

  /**
   * Beside a mouse pointer; above a finger, which would hide it (F-20).
   * @param move
   */
  function placePill(move: Move) {
    const pill = move.pill;
    if (!pill || pill.hidden) return;
    const width = pill.offsetWidth;
    const height = pill.offsetHeight;
    let left = move.mouse ? move.x + PILL_MOUSE_X : move.x - width / 2;
    let top = move.mouse
      ? move.y + PILL_MOUSE_Y
      : move.y - height - PILL_FINGER_GAP;
    // Over the strip it would hide the chips the pointer is choosing
    // from: under the strip instead, below a finger too.
    if (isOnStrip(move)) {
      top = move.strip!.getBoundingClientRect().bottom + PILL_FINGER_GAP;
    }
    left = Math.min(
      Math.max(left, PILL_MARGIN),
      window.innerWidth - width - PILL_MARGIN,
    );
    top = Math.min(
      Math.max(top, PILL_MARGIN),
      window.innerHeight - height - PILL_MARGIN,
    );
    pill.style.transform = `translate(${Math.round(left)}px, ${Math.round(top)}px)`;
  }

  /**
   * The other pages carried fly from their rows to the pill (F-20, as
   * Apple's and SortableJS's several-item drags gather); with less motion
   * asked for, or no Web Animations, they only fade where they are.
   * @param move
   */
  function gather(move: Move) {
    const pill = move.pill;
    if (!pill || prefersReducedMotion()) return;
    if (typeof document.body.animate !== 'function') return;
    const to = pill.getBoundingClientRect();
    // Every box read before any ghost goes in: each one added made the
    // next read lay the page out again (final review FR20: 100 rows took
    // 119 ms).
    const flights = move.carriedRows.map(row => {
      const from = row.getBoundingClientRect();
      const ghost = makeElement('div', {
        className: 'pfp-drag-ghost',
        'aria-hidden': 'true',
        text: titles.get(row) ?? '',
      });
      Object.assign(ghost.style, {
        left: `${from.left}px`,
        top: `${from.top}px`,
        width: `${from.width}px`,
        height: `${from.height}px`,
      });
      return {from, ghost};
    });
    document.body.append(...flights.map(({ghost}) => ghost));
    for (const {from, ghost} of flights) {
      const scale = from.width ? Math.min(1, to.width / from.width) : 1;
      ghost.animate(
        [
          {transform: 'translate(0, 0) scale(1)', opacity: 0.9},
          {
            transform:
              `translate(${to.left - from.left}px, ${to.top - from.top}px) ` +
              `scale(${scale})`,
            opacity: 0,
          },
        ],
        {duration: GATHER_MS, easing: 'ease-in'},
      ).onfinish = () => ghost.remove();
    }
  }

  /**
   * Takes the strip, the pill and the marks away.
   * @param move
   */
  function hideDropLook(move: Move) {
    move.target?.unmark();
    move.target = null;
    move.pill?.remove();
    move.strip?.remove();
    move.pill = null;
    move.strip = null;
    for (const candidate of move.candidates) {
      candidate.classList.remove(DROP_CANDIDATE);
    }
    for (const carried of move.carriedRows) {
      carried.classList.remove('pfp-row-carried');
    }
    move.row.classList.remove('pfp-row-placeholder', 'pfp-row-filing');
  }

  /** @param text Said to screen readers (the live region's text). */
  function announce(text: string) {
    status.textContent = text;
  }

  function trackPointer() {
    if (move!.filing) {
      aim(move!, aimAt(move!));
      // The strip lies above the rows too: over no chip, nothing moves.
      setOutside(
        move!,
        move!.target === null && (isOnStrip(move!) || isOutsideList(move!)),
      );
      if (move!.target?.follow) {
        // Over a folder's card: the folder stays in its own place, under
        // the card, which follows the pointer at half its size.
        const folder = move!.index.get(move!.target.element)!;
        if (move!.from < folder && move!.to >= folder) move!.to = folder - 1;
        if (move!.from > folder && move!.to <= folder) move!.to = folder + 1;
        layoutMove(move!);
        move!.row.style.transform =
          `${transformOf(pointerOffset(move!))} scale(${FILING_SCALE})`.trim();
        placePill(move!);
        return;
      }
      if (move!.several || move!.target || move!.outside) {
        // Into a folder only: the gap stays, the row waits in it, and the
        // pill follows the pointer. Out of the list the row waits at home.
        if (move!.outside && !move!.target) move!.to = move!.from;
        move!.row.style.transform = transformOf(layoutMove(move!));
        placePill(move!);
        return;
      }
    }
    if (move!.grid) {
      trackOnGrid(move!);
      return;
    }
    const self = move!.slots[move!.from];
    const offset = move!.y + window.scrollY - move!.startY;
    const centre = self.top + self.height / 2 + offset;
    let to = move!.from;
    move!.slots.forEach((slot, i) => {
      const middle = slot.top + slot.height / 2;
      if (i > move!.from && middle < centre) to = Math.max(to, i);
      if (i < move!.from && middle > centre) to = Math.min(to, i);
    });
    move!.to = Math.min(Math.max(to, move!.min), move!.max);
    layoutMove(move!);
    move!.row.style.transform = `translateY(${offset}px)`;
  }

  /**
   * A card follows the pointer both ways, and takes the place of the card
   * whose place its centre is nearest (feature G, G.2), as a row in a
   * list takes the place its centre has passed: ≡ is at a card's corner,
   * so the gap opens under the card, not under the pointer. A gap between
   * cards, or the empty end of the last line, counts as the nearest card.
   * A folder's card is not taken over: the card goes before it or after
   * it by cardZone, so the folder stays put as the card comes near and
   * its middle can be reached from any side (final review GR1). Places
   * are the cards' own, not where they have slid to, so the gap does not
   * run away from the card.
   * @param move
   */
  function trackOnGrid(move: Move) {
    const centre = centreOf(move);
    // The nearest line first, then the nearest card on it: the empty end
    // of a line is that line's, however near the line above.
    let to = move.to;
    let nearest = {dx: Infinity, dy: Infinity};
    for (let i = move.min; i <= move.max; i++) {
      const slot = move.slots[i];
      const dx = Math.max(
        slot.left - centre.x,
        0,
        centre.x - slot.left - slot.width,
      );
      const dy = Math.max(
        slot.top - centre.y,
        0,
        centre.y - slot.top - slot.height,
      );
      if (dy < nearest.dy || (dy === nearest.dy && dx < nearest.dx)) {
        nearest = {dx, dy};
        to = i;
      }
    }
    const slot = move.slots[to];
    if (
      move.filing &&
      to !== move.from &&
      slot.row.classList.contains(FOLDER_ROW)
    ) {
      const after = cardZone(slot, centre) === 'after';
      if (move.from < to && !after) to -= 1;
      if (move.from > to && after) to += 1;
    }
    move.to = Math.min(Math.max(to, move.min), move.max);
    layoutMove(move);
    move.row.style.transform = transformOf(pointerOffset(move));
  }

  function isDragEvent(event: PointerEvent): boolean {
    return move !== null && move.dragging && event.pointerId === move.pointerId;
  }

  function onDragMove(event: PointerEvent) {
    if (!isDragEvent(event)) return;
    move!.x = event.clientX;
    move!.y = event.clientY;
    trackPointer();
  }

  function autoScroll() {
    if (!move || !move.dragging) return;
    // With the strip at the top, the page scrolls up from below it, so a
    // pointer on its way to a chip leaves the page where it is.
    const strip = move.strip?.getBoundingClientRect();
    const onStrip =
      isOnStrip(move) ||
      (strip !== undefined && strip.height > 0 && move.y < strip.top);
    const edge = (strip && strip.height ? strip.bottom : 0) + DRAG_EDGE_PX;
    if (move.y < edge && !onStrip) {
      window.scrollBy(0, -DRAG_SCROLL_PX);
      trackPointer();
    } else if (move.y > window.innerHeight - DRAG_EDGE_PX) {
      window.scrollBy(0, DRAG_SCROLL_PX);
      trackPointer();
    }
    move.frame = requestAnimationFrame(autoScroll);
  }

  function releasePointer() {
    document.removeEventListener('pointermove', onDragMove);
    document.removeEventListener('pointerup', onDragEnd);
    document.removeEventListener('pointercancel', cancelDrag);
    document.removeEventListener('keydown', onDragKeydown, true);
    cancelAnimationFrame(move!.frame);
    move!.dragging = false;
  }

  function onDragEnd(event: PointerEvent) {
    if (!isDragEvent(event)) return;
    releasePointer();
    const done = move!;
    const {from, to, slots, target, ids, several} = done;
    // The rows as the user saw them: the list may have been read again
    // while this one was lifted (no redraw meanwhile).
    const order = slots.map(slot => slot.row.dataset.id!);
    const carriedRows = done.carriedRows;
    hideDropLook(done);
    if (target && !('other' in target.drop)) {
      // Into a folder: the rows leave at once, and the list is read again.
      done.to = done.from;
      finishMove(done);
      for (const row of [done.row, ...carriedRows]) {
        row.classList.add('pfp-row-gone');
      }
      move = null;
      hooks.drop(ids, target.drop);
      hooks.idle();
      return;
    }
    // Other folder… asks where once the rows are home; several pages
    // dropped between rows, and a page out of the list over no folder,
    // stay where they were (F-17; user request, 2026-12-05).
    if (target || several || done.outside) done.to = done.from;
    if (!target && (several || done.outside)) announce('Not moved.');
    settleMove(done, () => {
      move = null;
      if (target) hooks.drop(ids, target.drop);
      else if (from !== to && !several) {
        void hooks.commit(moveRequest(order, from, to));
      }
      hooks.idle();
    });
  }

  /** Pointer cancelled or Esc: every row slides back home. */
  function cancelDrag() {
    if (!move || !move.dragging) return;
    releasePointer();
    if (move.filing) {
      hideDropLook(move);
      announce('Not moved.');
    }
    move.to = move.from;
    settleMove(move, () => {
      move = null;
      hooks.idle();
    });
  }

  function onDragKeydown(event: KeyboardEvent) {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    cancelDrag();
  }

  return {makeHandle, isMoving: () => move !== null, status};
}
