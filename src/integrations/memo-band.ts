// Memo band (A1) (phase 2, T2.4 #11).
// A saved page shows its memo in a band at the top of Danbooru's content,
// so "why did I save this?" is answered where it is asked. One line until
// it is clicked, when there is more (▾); Copy puts it on the clipboard;
// Edit opens the save dialog at the memo; Hide puts it away until the
// page is left; Settings turns it off for good (user requests,
// 2026-12-05, for Copy, ▾, Edit's focus and Hide's words). The memo may
// come from another user's file: text only, links left as text.
import {ALIAS_BAND_ID, COPIED_MS, LOG_PREFIX, MEMO_BAND_ID} from '../config';
import {app} from '../registry';
import {makeElement} from '../ui/dom';
import {makeIcon} from '../ui/icons';
import {showToast} from '../ui/toast';
import {saveCurrentPage} from './hotkeys';

/** The band and how to put a memo in it. */
interface MemoBand {
  element: HTMLElement;
  show: (memo: string) => void;
}

/** The band, once made; updated in place so focus stays where it is. */
let memoBand: MemoBand | null = null;
/** Set by Hide: the band stays away until the next page load. */
let memoBandHidden = false;
/** Whether a missing #page has been reported, so it is only once. */
let memoBandWarned = false;

/**
 * @return The band and how to put a memo in it.
 */
function createMemoBand(): MemoBand {
  let memo = '';
  let expanded = false;
  const text = makeElement('span', {className: 'pfp-memo-band-text'});
  // Shown, and the band pressable, only when there is more to show.
  const more = makeElement('span', {
    className: 'pfp-memo-band-more',
    'aria-hidden': 'true',
  });
  more.append(makeIcon('chevron'));
  const toggle = makeElement(
    'button',
    {
      type: 'button',
      className: 'pfp-memo-band-toggle',
      onclick: () => {
        expanded = !expanded;
        draw();
      },
    },
    [makeIcon('bookmark'), text, more],
  );
  const action = (label: string, name: string, onclick: () => void) =>
    makeElement('button', {
      type: 'button',
      className: 'pfp-memo-band-action',
      title: name,
      'aria-label': name,
      text: label,
      onclick,
    });
  const copy = action('Copy', 'Copy memo', async () => {
    try {
      await navigator.clipboard.writeText(memo);
      copy.textContent = 'Copied';
      setTimeout(() => (copy.textContent = 'Copy'), COPIED_MS);
    } catch (err) {
      console.warn(LOG_PREFIX, err);
      showToast(`Could not copy: ${(err as Error).message || err}`, {
        error: true,
      });
    }
  });
  copy.setAttribute('aria-live', 'polite');
  const hide = action('Hide', 'Hide memo', () => {
    memoBandHidden = true;
    element.remove();
    showToast('Hidden on this page. Settings can turn the memo band off.');
  });
  hide.title = 'Hide until you leave this page';
  const element = makeElement(
    'div',
    {
      id: MEMO_BAND_ID,
      className: 'pfp-memo-band pfp-saved',
      role: 'note',
      'aria-label': 'Favorite Pages memo',
    },
    [
      toggle,
      copy,
      action('Edit', 'Edit memo', () => saveCurrentPage('memo')),
      hide,
    ],
  );
  // The band's width changes with the window, and with it whether the
  // first line fits.
  if (typeof ResizeObserver === 'function') {
    new ResizeObserver(() => fit()).observe(toggle);
  }

  /** Shut, the first line, with an ellipsis when more lines follow. */
  function draw(): void {
    const lines = memo.split('\n');
    text.textContent = expanded
      ? memo
      : lines.length > 1
        ? `${lines[0]} …`
        : lines[0];
    element.classList.toggle('pfp-memo-band-open', expanded);
    fit();
  }

  /**
   * Whether there is more than the shut band shows: another line, or a
   * first line cut short. When there is not, the band is no button at
   * all: no ▾, no pointer, no stop for Tab, nothing a press would change
   * (its text still reads, as a disabled button's does).
   */
  function fit(): void {
    const fits =
      !expanded && !memo.includes('\n') && text.scrollWidth <= room();
    // Disabled under the focus, the button would drop it to the page:
    // it waits until the focus leaves (review of the band, 2026-12-05).
    if (fits && !toggle.disabled && document.activeElement === toggle) {
      toggle.addEventListener('blur', fit, {once: true});
      return;
    }
    toggle.disabled = fits;
    if (fits) {
      toggle.removeAttribute('aria-expanded');
      toggle.removeAttribute('title');
    } else {
      toggle.setAttribute('aria-expanded', String(expanded));
      toggle.title = expanded
        ? 'Show the first line only'
        : 'Show the whole memo';
    }
  }

  /**
   * @return The width the shut line has without the ▾: its own while the
   *     ▾ is hidden, and up to the ▾'s far edge while it shows, so the
   *     line fits at the same width whichever way the window was going.
   */
  function room(): number {
    if (toggle.disabled) return text.clientWidth;
    return (
      more.getBoundingClientRect().right - text.getBoundingClientRect().left
    );
  }

  return {
    element,
    show(next) {
      memo = next;
      draw();
    },
  };
}

/**
 * Shows `memo` in the band as the first thing in Danbooru's #page (after
 * the alias band, when that is there), or
 * takes the band away when there is none to show.
 * @param memo The saved page's memo; empty when the page is not
 *     saved.
 */
export function showMemoBand(memo: string): void {
  if (!memo || memoBandHidden || !app.settings.showMemoBand) {
    if (memoBand) memoBand.element.remove();
    return;
  }
  const page = document.getElementById('page');
  if (!page) {
    if (!memoBandWarned) {
      console.warn(LOG_PREFIX, '#page not found; the memo is not shown');
      memoBandWarned = true;
    }
    return;
  }
  memoBand = memoBand || createMemoBand();
  memoBand.show(memo);
  // Under the alias band, which asks for a decision (B.6).
  const above = document.getElementById(ALIAS_BAND_ID);
  if (above && above.parentElement === page) {
    if (above.nextElementSibling !== memoBand.element) {
      above.after(memoBand.element);
    }
  } else if (page.firstElementChild !== memoBand.element) {
    page.prepend(memoBand.element);
  }
}
