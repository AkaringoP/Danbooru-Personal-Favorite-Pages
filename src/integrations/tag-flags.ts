// Tag memo flags (A2.6, A2.7): on Danbooru's upload page and post edit
// form, every tag in the tag box that has a memo (a saved wiki or artist
// page) gets an index flag in a row just before the related tags. Danbooru
// markup from danbooru/danbooru 70794d9 (the live site, checked
// 2026-12-13): the tag box `#post_tag_string` in `.tag-editor` with its
// counter `.tag-count` (TagEditorComponent, tag_editor.js; before
// 5ae5759 the counter was `[data-tag-counter]`, tag_counter.js), the
// colored tag input beta's `.colored-tag-input` round the box
// (colored_tag_input.js, 80bc0c0), `#related-tags-container`
// (_container.html.erb, upload_post_component), and the edit dialog
// `dialog#edit-dialog.dialog-component`, a `<dialog>` of Danbooru's
// (jQuery UI's before danbooru 8ac3990, 2026-12-21), moved to <body> when
// it is first opened (at load since 4189d92), which takes the same
// `form#form` node into its `.dialog-content` while it is open and gives
// it back on close (tag_editor_dialog.js TagEditorDialog, 4189d92; in
// posts.js before).
import {LOG_PREFIX} from '../config';
import {
  buildMemoIndex,
  knownCategories,
  lookUpCategories,
} from '../features/tag-memo/memo-index';
import type {TagMemo} from '../features/tag-memo/memo-index';
import {matchMemos, sortFlags, splitTagInput} from '../features/tag-memo/parse';
import type {User} from '../model/user';
import {app, stateRefreshers} from '../registry';
import {readTagCache} from '../storage/tag-cache';
import {createFlagRow} from './tag-flag-row';

const TAG_FIELD = '#post_tag_string';
const RELATED_TAGS = '#related-tags-container';
/** The tag box's counter in its `.tag-editor`. */
const TAG_COUNT = '.tag-count';
/** The counter before 5ae5759, for a Danbooru that still has it. */
const OLD_TAG_COUNTER = `[data-tag-counter][data-for="${TAG_FIELD}"]`;
/**
 * The colored tag input beta (colored_tag_input.js, 80bc0c0): a box round
 * the tag box whose overlay draws the tags in colour behind it, redrawn on
 * every change, the jQuery-only ones included.
 */
const COLORED_INPUT = '.colored-tag-input';
const COLORED_OVERLAY = '.colored-tag-input-overlay';
const EDIT_DIALOG = '#edit-dialog';
/**
 * A post search's hidden quick edit form: a tag box with no related tags
 * (posts/index.html.erb, danbooru/danbooru 03c4210). No flags there, and
 * no warning (final review R31).
 */
const QUICK_EDIT_FORM = '#quick-edit-form';
/** Typing settles for this long before the flags follow. */
const INPUT_DELAY_MS = 150;
/**
 * The tag box is compared with its last text this often, for changes no
 * event reports (another script setting the value, a form reset).
 */
const POLL_MS = 1000;

/**
 * @param root
 * @return Category by tag from the page's own tag links: the post's tag
 *     list and the related tags carry `tag-type-N` on the element with
 *     `data-tag-name` or on its list item.
 */
function categoriesOnPage(root: ParentNode): Map<string, number> {
  const found = new Map<string, number>();
  for (const node of root.querySelectorAll<HTMLElement>('[data-tag-name]')) {
    const holder = node.closest('[class*="tag-type-"]');
    const match = holder && /\btag-type-(\d)\b/.exec(holder.className);
    const tag = node.dataset.tagName;
    if (match && tag && !found.has(tag)) found.set(tag, Number(match[1]));
  }
  return found;
}

/**
 * @param element
 * @return Whether it is shown: neither it nor anything around it is
 *     hidden. A post's edit form is in every post page, hidden until the
 *     Edit tab or Shift+E (posts/show.html.erb `#edit`, posts.js).
 */
function isShown(element: Element): boolean {
  for (let node: Element | null = element; node; node = node.parentElement) {
    if ((node as HTMLElement).hidden) return false;
    if (getComputedStyle(node).display === 'none') return false;
  }
  return true;
}

/**
 * Puts the row where it belongs: just before the related tags; in the
 * edit dialog, between the "Tags" line and the tag box, as the dialog's
 * top part is what stays in view. With the colored tag input the row goes
 * before its box, never in it: the tag box and the overlay each fill that
 * box, which has a height of its own and hides what runs over, so a row in
 * it would push the text a row's height off its colours and out of the
 * box. That box is inside `div.input` since danbooru 80bc0c0 (2026-12-22),
 * round it before; the row goes just before it either way.
 * @param row
 * @param field The tag box.
 */
function placeRow(row: HTMLElement, field: HTMLElement): void {
  const inDialog = field.closest(EDIT_DIALOG) !== null;
  const anchor = inDialog
    ? (field.closest(COLORED_INPUT) ??
      field.closest('div.input') ??
      field.parentElement)
    : document.querySelector(RELATED_TAGS);
  if (anchor && row.nextElementSibling !== anchor) anchor.before(row);
}

/**
 * Starts the flags on a page with a tag box. Pages without one get
 * nothing: no row, no listeners, no timer.
 * @param user
 */
export async function initTagFlags(user: User): Promise<void> {
  const field = document.querySelector<HTMLTextAreaElement>(TAG_FIELD);
  if (!field || field.closest(QUICK_EDIT_FORM)) return;
  // Settings can turn every flag off (each page has its own switch too).
  await app.settingsReady;
  if (!app.settings.showTagFlags) return;
  if (!document.querySelector(RELATED_TAGS)) {
    console.warn(LOG_PREFIX, 'no #related-tags-container: memo flags left out');
    return;
  }
  const row = createFlagRow(user.id, field);
  placeRow(row.element, field);

  let index = new Map<string, TagMemo[]>();
  /** Categories from the cache and from lookups made on this page. */
  const categories = new Map<string, number>();
  /** Tags already asked about, so a tag Danbooru does not know is asked once. */
  const asked = new Set<string>();
  let lastText: string | null = null;

  const refresh = (force = false) => {
    const text = field.value;
    if (!force && text === lastText) return;
    lastText = text;
    const matched = matchMemos(splitTagInput(text), index);
    const {known, missing} = knownCategories(
      matched.map(flag => flag.tag),
      index,
      categoriesOnPage(document),
      categories,
    );
    row.render(
      sortFlags(
        matched.map(flag => ({...flag, category: known.get(flag.tag) ?? null})),
      ),
    );
    const ask = missing.filter(name => !asked.has(name));
    if (!ask.length) return;
    for (const name of ask) asked.add(name);
    void lookUpCategories(user.id, ask, Date.now()).then(found => {
      for (const [name, category] of found) categories.set(name, category);
      if (found.size) refresh(true);
    });
  };

  const reload = async () => {
    try {
      const now = Date.now();
      const [built, cache] = await Promise.all([
        buildMemoIndex(user.id, now),
        readTagCache(user.id, now),
      ]);
      index = built;
      for (const [name, category] of cache.categories) {
        if (!categories.has(name)) categories.set(name, category);
      }
    } catch (err) {
      console.error(LOG_PREFIX, err);
      return;
    }
    refresh(true);
  };
  // The memos are read once the tag box shows: a post page holds its
  // edit form hidden, and most post pages are only looked at (final
  // review R33). Then a memo saved, edited or removed (here or in
  // another tab) redraws.
  let started = false;
  const start = () => {
    if (started || !isShown(field)) return;
    started = true;
    shown.disconnect();
    stateRefreshers.add(reload);
    void reload();
  };
  const shown = new MutationObserver(start);
  for (let node = field.parentElement; node; node = node.parentElement) {
    shown.observe(node, {attributeFilter: ['style', 'class', 'hidden']});
  }
  start();

  // Typing (a native input event), and everything else that changes the
  // box through Danbooru's own code: the related tags and autocomplete
  // fire jQuery-only events, but the counter's text follows the number of
  // tags (tag_editor.js updateTagCount), and the colored tag input's
  // overlay is drawn again on every change (colored_tag_input.js render).
  // A word swapped for another changes neither the count nor, without the
  // beta, anything else: the once-a-second comparison catches it.
  let timer: ReturnType<typeof setTimeout> | undefined;
  const soon = () => {
    clearTimeout(timer);
    timer = setTimeout(() => refresh(), INPUT_DELAY_MS);
  };
  field.addEventListener('input', soon);
  const counter =
    field.closest('.tag-editor')?.querySelector(TAG_COUNT) ??
    document.querySelector(OLD_TAG_COUNTER);
  if (counter) {
    new MutationObserver(soon).observe(counter, {
      childList: true,
      subtree: true,
      characterData: true,
    });
  }
  const overlay = field.closest(COLORED_INPUT)?.querySelector(COLORED_OVERLAY);
  if (overlay) new MutationObserver(soon).observe(overlay, {childList: true});
  setInterval(() => refresh(), POLL_MS);

  // The edit dialog: opening moves the form out of its place into the
  // dialog, closing hands it back. Either way the row moves with it. <body>
  // is watched too, for a Danbooru that puts the form's dialog there.
  const home = field.form?.parentElement;
  const onMove = () => {
    placeRow(row.element, field);
    start();
  };
  new MutationObserver(onMove).observe(document.body, {childList: true});
  if (home) new MutationObserver(onMove).observe(home, {childList: true});
}
