// Ticking rows by sliding along the round marks on a phone (feature F,
// F.5e; F-19 a, user decision 2026-12-05).
import {SWIPE_START_PX} from '../../config';
import {isMobileLayout} from '../../ui/dom';
import {tableRows} from './state';
import type {ListState} from './state';

/** Distance from the window's edge that scrolls the page while sliding. */
const SLIDE_EDGE_PX = 48;
const SLIDE_SCROLL_PX = 12;
/** How long after a slide the tick under the finger ignores its click. */
const CLICK_AFTER_MS = 500;

/** What the slide asks of the selection. */
export interface SlideHooks {
  /** Whether a slide may start: a page is ticked already. */
  active(): boolean;
  /** @return Whether the page is ticked. */
  isTicked(id: string): boolean;
  /**
   * Ticks (true) or unticks the pages and shows it.
   * @param ticks The rows on view, each with its state now.
   * @param last The row the finger is at.
   */
  set(ticks: ReadonlyMap<string, boolean>, last: string): void;
  /** A slide has ended: a redraw held back meanwhile may run. */
  ended(): void;
}

/** The slide on a list's round marks. */
export interface ListSlide {
  /** Puts the slide on a row's round mark. */
  attach(box: HTMLElement, id: string): void;
  /** Whether a finger is sliding: no redraw meanwhile. */
  isSliding(): boolean;
}

/** A finger on a round mark (see createSlide). */
interface Slide {
  pointerId: number;
  /** The page whose mark it landed on. */
  startId: string;
  /** Where it landed, and where it is now (client y). */
  startY: number;
  y: number;
  /** Moved far enough up or down to be a slide, not a tap. */
  started: boolean;
  /** What the rows it passes become: the first row's state after a tap. */
  to: boolean;
  /**
   * The rows on view, where they stand in their table body, and as they
   * were. Measured from the body, which a line above the table showing or
   * going (Select all N) moves while the finger slides.
   */
  slots: Array<{id: string; top: number; ticked: boolean}>;
  body: HTMLElement | null;
  from: number;
  frame: number;
}

/**
 * With a page ticked, a finger that lands on a round mark and moves up or
 * down ticks every row it passes, or unticks them when the first row was
 * ticked, as Google Photos' and Android's gesture selection do; going
 * back leaves the rows it no longer covers as they were. A tap still
 * ticks one row, and with nothing ticked a finger on a mark scrolls the
 * page as ever: the marks take a finger's moves (touch-action: none,
 * styles.css) only while something is ticked, as a browser decides that
 * when the finger lands. The rows change in place, never redrawn (Firefox
 * for Android loses a pointer whose element is replaced); the rows under
 * the finger are found from where they stand, as a touch pointer stays
 * with the element it landed on; the list is not redrawn under it
 * (isSliding).
 * @param state
 * @param hooks
 */
export function createSlide(state: ListState, hooks: SlideHooks): ListSlide {
  let slide: Slide | null = null;

  function onDown(event: PointerEvent, id: string) {
    // A slide whose finger was lost (no pointerup came) gives way.
    if (slide && slide.pointerId !== event.pointerId) stop();
    if (
      slide ||
      event.pointerType === 'mouse' ||
      event.isPrimary === false ||
      !isMobileLayout() ||
      !hooks.active()
    ) {
      return;
    }
    slide = {
      pointerId: event.pointerId,
      startId: id,
      startY: event.clientY,
      y: event.clientY,
      started: false,
      to: false,
      slots: [],
      body: null,
      from: 0,
      frame: 0,
    };
    document.addEventListener('pointermove', onMove);
    document.addEventListener('pointerup', onEnd);
    document.addEventListener('pointercancel', onEnd);
  }

  function onMove(event: PointerEvent) {
    if (!slide || event.pointerId !== slide.pointerId) return;
    slide.y = event.clientY;
    if (!slide.started) {
      if (Math.abs(slide.y - slide.startY) <= SWIPE_START_PX) return;
      if (!begin(slide)) return;
    }
    apply(slide);
  }

  /**
   * @param current
   * @return Whether the slide could start: its row is still on view.
   */
  function begin(current: Slide): boolean {
    const rows = tableRows(state);
    current.body = rows[0]?.parentElement ?? null;
    const base = current.body?.getBoundingClientRect().top ?? 0;
    current.slots = rows.map(row => ({
      id: row.dataset.id!,
      top: row.getBoundingClientRect().top - base,
      ticked: hooks.isTicked(row.dataset.id!),
    }));
    current.from = current.slots.findIndex(slot => slot.id === current.startId);
    if (current.from < 0) {
      stop();
      return false;
    }
    current.to = !current.slots[current.from].ticked;
    current.started = true;
    current.frame = requestAnimationFrame(autoScroll);
    return true;
  }

  /**
   * The rows from the first to the one the finger is at take the slide's
   * state; the others are as they were.
   * @param current
   */
  function apply(current: Slide) {
    const y = current.y - (current.body?.getBoundingClientRect().top ?? 0);
    let at = 0;
    current.slots.forEach((slot, i) => {
      if (slot.top <= y) at = i;
    });
    const low = Math.min(at, current.from);
    const high = Math.max(at, current.from);
    hooks.set(
      new Map(
        current.slots.map((slot, i) => [
          slot.id,
          low <= i && i <= high ? current.to : slot.ticked,
        ]),
      ),
      current.slots[at].id,
    );
  }

  function autoScroll() {
    if (!slide || !slide.started) return;
    if (slide.y < SLIDE_EDGE_PX) {
      window.scrollBy(0, -SLIDE_SCROLL_PX);
      apply(slide);
    } else if (slide.y > window.innerHeight - SLIDE_EDGE_PX) {
      window.scrollBy(0, SLIDE_SCROLL_PX);
      apply(slide);
    }
    slide.frame = requestAnimationFrame(autoScroll);
  }

  function onEnd(event: PointerEvent) {
    if (!slide || event.pointerId !== slide.pointerId) return;
    // The browser may still click the tick under the finger, where it
    // landed or where it was lifted: the slide has set it already.
    if (slide.started) {
      const at = document
        .elementFromPoint?.(event.clientX, event.clientY)
        ?.closest<HTMLElement>('.pfp-select-box');
      const startId = slide.startId;
      const start = tableRows(state)
        .find(row => row.dataset.id === startId)
        ?.querySelector<HTMLElement>('.pfp-select-box');
      ignoreNextTickClick([start, at]);
    }
    const ended = slide.started;
    stop();
    if (ended) hooks.ended();
  }

  function stop() {
    if (!slide) return;
    cancelAnimationFrame(slide.frame);
    slide = null;
    document.removeEventListener('pointermove', onMove);
    document.removeEventListener('pointerup', onEnd);
    document.removeEventListener('pointercancel', onEnd);
  }

  return {
    attach: (box, id) => {
      box.addEventListener('pointerdown', event => onDown(event, id));
    },
    isSliding: () => slide !== null && slide.started,
  };
}

/**
 * Swallows a click that comes right after a slide on the ticks the finger
 * landed or was lifted on; a tap on any other tick ticks it.
 * @param boxes
 */
function ignoreNextTickClick(
  boxes: ReadonlyArray<HTMLElement | null | undefined>,
) {
  const listening = new AbortController();
  document.addEventListener(
    'click',
    event => {
      const box = (event.target as Element | null)?.closest?.(
        '.pfp-select-box',
      );
      if (!box || !boxes.includes(box as HTMLElement)) return;
      event.preventDefault();
      event.stopPropagation();
      listening.abort();
    },
    {capture: true, signal: listening.signal},
  );
  setTimeout(() => listening.abort(), CLICK_AFTER_MS);
}
