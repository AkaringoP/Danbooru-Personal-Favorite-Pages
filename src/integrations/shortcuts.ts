// Keyboard shortcuts page (Resolved 56) (phase 2, T2.4 #11).
import {
  EXPORT_HOTKEY,
  IMPORT_HOTKEY,
  LIST_HOTKEY,
  SAVE_HOTKEY,
} from '../config';
import type {Hotkey} from '../config';
import {makeElement} from '../ui/dom';
import {hotkeyKeys} from '../ui/keys';

/** Danbooru's keyboard shortcuts page, and our box on it (or its copy). */
const SHORTCUTS_PATH = '/static/keyboard_shortcuts';
const SHORTCUTS_SECTION_CLASS = 'pfp-shortcuts';
/** Danbooru's windows the ? key's shortcuts may be put in. */
const SHORTCUTS_WINDOWS = 'dialog.dialog-component';

/**
 * Danbooru's keyboard shortcuts get a "Favorite Pages" box after
 * "Favorite Groups", built like the boxes around it: on the page itself
 * (/static/keyboard_shortcuts), and in the window the ? key opens over
 * any page, which Danbooru appends to <body> filled from that page's HTML:
 * a `<dialog class="dialog-component">` (dialog.js, Dialog.open; danbooru
 * 5ea9b78, 2026-12-15; a jQuery UI `.ui-dialog` before it, a widget
 * Danbooru no longer has since b34803c, 2026-12-21).
 * The list page's q is left out: it is Danbooru's own "Focus search box",
 * which the list's filter answers.
 */
export function initShortcutsHelp(): void {
  if (location.pathname === SHORTCUTS_PATH) addShortcutsBox(document);
  new MutationObserver(records => {
    for (const {addedNodes} of records) {
      for (const node of addedNodes) {
        if (node instanceof Element && node.matches(SHORTCUTS_WINDOWS)) {
          addShortcutsBox(node);
        }
      }
    }
  }).observe(document.body, {childList: true});
}

/**
 * @param root The shortcuts page, or the ? window.
 */
function addShortcutsBox(root: Document | Element): void {
  const heading = [...root.querySelectorAll('h2')].find(
    node => node.textContent!.trim() === 'Favorite Groups',
  );
  // Any other dialog: not the shortcuts.
  if (!heading || !heading.parentElement) return;
  if (root.querySelector(`.${SHORTCUTS_SECTION_CLASS}`)) return;
  const item = (hotkey: Hotkey, text: string) =>
    makeElement('li', {}, [...hotkeyKeys(hotkey), ` ${text}`]);
  heading.parentElement.after(
    makeElement(
      'div',
      {
        className: SHORTCUTS_SECTION_CLASS,
      },
      [
        makeElement('h2', {text: 'Favorite Pages'}),
        makeElement('ul', {className: 'space-y-2'}, [
          item(SAVE_HOTKEY, 'Save this page (or edit it)'),
          item(LIST_HOTKEY, 'Open the Favorite Pages panel'),
          item(EXPORT_HOTKEY, 'Export (list page)'),
          item(IMPORT_HOTKEY, 'Import (list page)'),
        ]),
      ],
    ),
  );
}
