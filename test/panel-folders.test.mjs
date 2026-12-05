/**
 * Folders in the quick panel (feature F, F.6; mock-ups 13 and 14, user
 * decision "A로", 2026-12-05): the top mixes folders and the pages in none
 * in one order; a folder is entered by Enter, → or a click and left by ←,
 * All or, in the phone drawer, Back; typing at the top looks in every
 * folder and names each page's; the New group spans every folder; the
 * panel opens in the folder of the page being viewed.
 */
import {test, after} from 'node:test';
import assert from 'node:assert/strict';
import {IDBFactory} from 'fake-indexeddb';
import {
  BASE_TIME, SITE, danbooruBody, loadScript, pageReady, press, putPageState,
  seed, settle, waitFor,
} from './harness.mjs';

const opened = [];
after(async () => {
  await settle(20);
  for (const pfp of opened) pfp.close();
});

const SAMPLE = {
  folders: [
    {id: 'f-art', name: 'Art', sortOrder: 1500},
    {id: 'f-tags', name: 'Tag gardening', sortOrder: 3500},
  ],
  pages: [
    {url: '/posts?tags=a', title: 'Loose A', sortOrder: 1000},
    {url: '/posts?tags=b', title: 'Loose B', sortOrder: 2000},
    {url: '/artists/1', title: 'Artist one', folderId: 'f-art',
      sortOrder: 100},
    {url: '/forum_topics/9', title: 'Topic nine', folderId: 'f-art',
      sortOrder: 200, memo: 'read it'},
  ],
};

/**
 * A browser's database with these pages and folders, each page checked
 * today, so the panel asks Danbooru nothing.
 * @param {!Object} stored `pages`, `folders` and `states` (page_state
 *     rows by page index).
 * @return {!Promise<!IDBFactory>}
 */
async function database({pages = [], folders = [], states = {}}) {
  const indexedDB = new IDBFactory();
  const seeder = loadScript({url: `${SITE}/static/blank`, indexedDB});
  const records = await seed(seeder, pages);
  for (const [i, record] of records.entries()) {
    await putPageState(seeder, [record.id],
        {check: {checkedAt: Date.now()}, ...states[i]});
  }
  const requestToPromise = seeder.probe('requestToPromise');
  await seeder.probe('withStore')('folders', 'readwrite', async (store) => {
    for (const [i, folder] of folders.entries()) {
      await requestToPromise(store.put({
        userId: 1, pinned: false, createdAt: BASE_TIME + i,
        updatedAt: BASE_TIME + i, deletedAt: null, ...folder,
      }));
    }
  });
  seeder.close();
  return indexedDB;
}

/**
 * A Danbooru page with these stored.
 * @param {!Object} stored As database().
 * @param {!Object=} options loadScript's.
 */
async function open(stored = SAMPLE, options = {}) {
  const pfp = loadScript({
    body: danbooruBody('<p>content</p>'),
    indexedDB: await database(stored),
    // Nothing is due; anything asked never answers.
    fetch: () => new Promise(() => {}),
    ...options,
  });
  opened.push(pfp);
  await pageReady(pfp);
  return pfp;
}

const optionsOf = (pfp) => pfp.$$('.pfp-option');
const titlesOf = (pfp) =>
  pfp.$$('.pfp-option-title').map((each) => each.textContent);
const picked = (pfp) =>
  pfp.$('.pfp-option[aria-selected="true"] .pfp-option-title')?.textContent;
const filter = (pfp) => pfp.$('.pfp-popover-filter');
const path = (pfp) => pfp.$('.pfp-popover-path');
const message = (pfp) => {
  const shown = pfp.$('.pfp-popover-message');
  return shown.hidden ? '' : shown.textContent;
};
/** @return {string} What shows: the text read to screen readers only left out. */
function shownText(element) {
  const copy = element.cloneNode(true);
  for (const hidden of copy.querySelectorAll('.pfp-live')) hidden.remove();
  return copy.textContent;
}
/** @return {string} What the panel last said to screen readers. */
const live = (pfp) =>
  pfp.$('.pfp-popover .pfp-live[role="status"]').textContent;
const hints = (pfp) => pfp.$$('.pfp-popover-keys > span')
    .filter((hint) => !hint.hidden).map((hint) => hint.textContent);

function type(pfp, text) {
  filter(pfp).value = text;
  filter(pfp).dispatchEvent(new pfp.window.Event('input', {bubbles: true}));
}

/** Opens with Shift+L and waits for these titles. */
async function openPanel(pfp, titles) {
  press(pfp, 'KeyL', {shiftKey: true});
  await waitFor(() => titlesOf(pfp).join('|') === titles.join('|'));
}

const ROOT = ['Loose A', 'Art', 'Loose B', 'Tag gardening'];

test('the top lists the folders among the pages in one order, each with ' +
    'its count, its first titles and a ›', async () => {
  const pfp = await open();
  await openPanel(pfp, ROOT);
  const art = optionsOf(pfp)[1];
  assert.ok(art.classList.contains('pfp-option-folder'));
  assert.equal(art.getAttribute('role'), 'option');
  assert.equal(art.getAttribute('href'), '/favorite_pages?folder=f-art');
  assert.equal(art.getAttribute('aria-label'), 'Art, folder, 2 pages');
  assert.equal(art.querySelector('.pfp-option-count').textContent,
      '2 pages');
  assert.ok(art.querySelector('.pfp-icon-folder'));
  assert.ok(art.querySelector('.pfp-icon-next'));
  assert.equal(art.querySelector('.pfp-option-preview').textContent,
      'Artist one, Topic nine');
  const tags = optionsOf(pfp)[3];
  assert.equal(tags.querySelector('.pfp-option-count').textContent,
      '0 pages');
  assert.equal(tags.querySelector('.pfp-option-preview'), null);
  assert.equal(path(pfp).hidden, true);
  assert.equal(filter(pfp).placeholder, 'Filter by title, memo or URL');
  assert.deepEqual(hints(pfp), [
    '↑↓ select', '→ into folder', 'Enter open', 'ShiftEnter new tab',
    'Esc close',
  ]);
  assert.equal(pfp.$('.pfp-popover-manage').textContent, 'Manage (4) →');
  assert.equal(picked(pfp), 'Loose A');
});

test('Enter goes into a folder and ← comes out, picking it; → goes in too',
    async () => {
      const pfp = await open();
      await openPanel(pfp, ROOT);
      press(pfp, 'ArrowDown');
      assert.equal(picked(pfp), 'Art');
      const enter = press(pfp, 'Enter');
      assert.equal(enter.defaultPrevented, true);
      assert.deepEqual(titlesOf(pfp), ['Artist one', 'Topic nine']);
      assert.equal(picked(pfp), 'Artist one');
      assert.equal(path(pfp).hidden, false);
      assert.equal(path(pfp).querySelector('.pfp-popover-folder-name')
          .textContent, 'Art');
      assert.equal(path(pfp).querySelector('.pfp-popover-folder-count')
          .textContent, '2 pages');
      assert.equal(path(pfp).querySelector('.pfp-popover-back')
          .getAttribute('aria-label'), 'Back to All');
      assert.equal(filter(pfp).placeholder, 'Filter Art');
      assert.equal(filter(pfp).getAttribute('aria-label'),
          'Filter the folder Art');
      assert.equal(pfp.$('.pfp-popover-list').getAttribute('aria-label'),
          'Pages in the folder Art');
      assert.deepEqual(hints(pfp), [
        '↑↓ select', '← back', 'Enter open', 'ShiftEnter new tab',
        'Esc close',
      ]);
      // Inside, the pages carry no folder name: the path says it.
      assert.equal(pfp.$('.pfp-option-in'), null);
      assert.deepEqual(pfp.navigations, []);

      const back = press(pfp, 'ArrowLeft');
      assert.equal(back.defaultPrevented, true);
      assert.deepEqual(titlesOf(pfp), ROOT);
      assert.equal(picked(pfp), 'Art', 'the folder left');
      assert.equal(path(pfp).hidden, true);
      assert.equal(pfp.$('.pfp-popover-list').getAttribute('aria-label'),
          'Favorite pages');

      // → on a page moves in the text; on a folder it goes in.
      press(pfp, 'ArrowUp');
      assert.equal(press(pfp, 'ArrowRight').defaultPrevented, false);
      assert.deepEqual(titlesOf(pfp), ROOT);
      press(pfp, 'ArrowDown');
      assert.equal(press(pfp, 'ArrowRight').defaultPrevented, true);
      assert.deepEqual(titlesOf(pfp), ['Artist one', 'Topic nine']);
      // With a modifier, ← is the browser's.
      assert.equal(press(pfp, 'ArrowLeft', {altKey: true}).defaultPrevented,
          false);
      assert.equal(path(pfp).hidden, false);
      // All comes out too, and the focus stays in the filter.
      path(pfp).querySelector('.pfp-popover-back').click();
      assert.deepEqual(titlesOf(pfp), ROOT);
      assert.equal(pfp.document.activeElement, filter(pfp));
    });

test('in a folder the filter looks in it only; All keeps the text and ' +
    'looks in every folder', async () => {
  const pfp = await open();
  await openPanel(pfp, ROOT);
  press(pfp, 'ArrowDown');
  press(pfp, 'Enter');
  type(pfp, 'READ IT');
  assert.deepEqual(titlesOf(pfp), ['Topic nine']);
  // None here: the others', under their heading (final review FR11).
  type(pfp, 'loose');
  assert.deepEqual(titlesOf(pfp), ['Loose A', 'Loose B']);
  assert.ok(pfp.$('.pfp-option-group-others'));
  assert.equal(message(pfp), '');
  // With text, ← moves in it.
  assert.equal(press(pfp, 'ArrowLeft').defaultPrevented, false);
  assert.equal(path(pfp).hidden, false);
  path(pfp).querySelector('.pfp-popover-back').click();
  assert.deepEqual(titlesOf(pfp), ['Loose A', 'Loose B']);
  assert.equal(pfp.$('.pfp-option-group-others'), null);
  assert.equal(filter(pfp).value, 'loose');
  assert.equal(picked(pfp), 'Loose A');
});

test('typing at the top looks in every folder, in the list\'s order, and ' +
    'names the folder of each page', async () => {
  const pfp = await open();
  await openPanel(pfp, ROOT);
  type(pfp, '/');
  assert.deepEqual(titlesOf(pfp),
      ['Loose A', 'Artist one', 'Topic nine', 'Loose B']);
  const named = optionsOf(pfp).map((option) => {
    const label = option.querySelector('.pfp-option-in');
    return label ? shownText(label) : null;
  });
  assert.deepEqual(named, [null, 'Art', 'Art', null]);
  const label = optionsOf(pfp)[1].querySelector('.pfp-option-in');
  assert.equal(label.title, 'In the folder Art');
  // A screen reader reads the folder apart from the address.
  assert.equal(optionsOf(pfp)[1].querySelector('.pfp-option-url').textContent,
      'In the folder Art,/artists/1');
  assert.deepEqual([...label.querySelectorAll('.pfp-live')]
      .map((each) => each.textContent), ['In the folder ', ',']);
  assert.deepEqual(hints(pfp).slice(0, 2), ['↑↓ select', '→ into folder']);
  // No folder is listed, so → moves in the text.
  assert.equal(press(pfp, 'ArrowRight').defaultPrevented, false);
  type(pfp, 'zzz');
  assert.equal(message(pfp), 'No pages match the filter.');
  type(pfp, '');
  assert.deepEqual(titlesOf(pfp), ROOT);
});

test('the order picked applies at the top, folders first, and inside',
    async () => {
      const pfp = await open();
      await openPanel(pfp, ROOT);
      const select = pfp.$('.pfp-popover-sort');
      select.value = 'title';
      select.dispatchEvent(new pfp.window.Event('change', {bubbles: true}));
      assert.deepEqual(titlesOf(pfp),
          ['Art', 'Tag gardening', 'Loose A', 'Loose B']);
      pfp.$('.pfp-popover-dir').click();
      assert.deepEqual(titlesOf(pfp),
          ['Tag gardening', 'Art', 'Loose B', 'Loose A']);
      press(pfp, 'ArrowDown');
      press(pfp, 'Enter');
      assert.deepEqual(titlesOf(pfp), ['Topic nine', 'Artist one']);
      assert.equal(pfp.$('.pfp-popover-path .pfp-popover-folder-name')
          .textContent, 'Art');
    });

test('a click goes into a folder; one that opens a tab is the browser\'s, ' +
    'and Shift+Enter opens its list page in a new tab', async () => {
  const pfp = await open();
  await openPanel(pfp, ROOT);
  const art = () => optionsOf(pfp).find((option) =>
    option.classList.contains('pfp-option-folder'));
  const ctrl = new pfp.window.MouseEvent('click',
      {bubbles: true, cancelable: true, ctrlKey: true});
  art().dispatchEvent(ctrl);
  assert.equal(ctrl.defaultPrevented, false);
  assert.deepEqual(titlesOf(pfp), ROOT);
  const plain = new pfp.window.MouseEvent('click',
      {bubbles: true, cancelable: true});
  art().dispatchEvent(plain);
  assert.equal(plain.defaultPrevented, true);
  assert.deepEqual(titlesOf(pfp), ['Artist one', 'Topic nine']);
  press(pfp, 'ArrowLeft');
  press(pfp, 'Enter', {shiftKey: true});
  assert.equal(pfp.$('.pfp-popover'), null);
  await waitFor(() => pfp.opened.length === 1);
  assert.deepEqual(pfp.opened, [{url: '/favorite_pages?folder=f-art',
    target: '_blank', features: 'noopener'}]);
  assert.deepEqual(pfp.navigations, []);
});

test('an empty folder says so; a list of folders only lists them',
    async () => {
      const pfp = await open({folders: SAMPLE.folders});
      await openPanel(pfp, ['Art', 'Tag gardening']);
      assert.equal(message(pfp), '');
      press(pfp, 'Enter');
      assert.deepEqual(titlesOf(pfp), []);
      assert.equal(message(pfp), 'No pages in this folder yet.');
      assert.equal(pfp.$('.pfp-popover-path .pfp-popover-folder-count')
          .textContent, '0 pages');
    });

test('no folders: the top is as before, with no folder key hint',
    async () => {
      const pfp = await open({pages: SAMPLE.pages.slice(0, 2)});
      await openPanel(pfp, ['Loose A', 'Loose B']);
      assert.deepEqual(hints(pfp), [
        '↑↓ select', 'Enter open', 'ShiftEnter new tab', 'Esc close',
      ]);
      assert.equal(pfp.$('.pfp-option-in'), null);
      assert.equal(press(pfp, 'ArrowRight').defaultPrevented, false);
    });

test('on a page in a folder the panel opens in it at that page, which ' +
    'says so; ← goes to the top with the folder picked', async () => {
  const pfp = await open(SAMPLE, {url: `${SITE}/forum_topics/9`});
  await openPanel(pfp, ['Artist one', 'Topic nine']);
  assert.equal(picked(pfp), 'Topic nine');
  const here = optionsOf(pfp)[1];
  assert.equal(here.getAttribute('aria-current'), 'page');
  assert.equal(here.querySelector('.pfp-option-here').textContent,
      'This page');
  assert.equal(pfp.$$('.pfp-option-here').length, 1);
  assert.equal(path(pfp).hidden, false);
  press(pfp, 'ArrowLeft');
  assert.deepEqual(titlesOf(pfp), ROOT);
  assert.equal(picked(pfp), 'Art');
  // Typed into and cleared at the top: the folder of the page viewed.
  type(pfp, 'loose');
  type(pfp, '');
  assert.equal(picked(pfp), 'Art');
});

test('typed before the list is read: the panel opens in the folder all ' +
    'the same, and what is not there shows under "In other folders" ' +
    '(final review FR11)', async () => {
  const pfp = await open({folders: SAMPLE.folders, pages: [
    ...SAMPLE.pages,
    {url: '/wiki_pages/howto:tag', title: 'Loose ends', folderId: 'f-tags',
      sortOrder: 50},
  ]}, {url: `${SITE}/forum_topics/9`});
  press(pfp, 'KeyL', {shiftKey: true});
  type(pfp, 'o');
  await waitFor(() => optionsOf(pfp).length);
  assert.equal(path(pfp).hidden, false);
  assert.equal(filter(pfp).placeholder, 'Filter Art');
  assert.deepEqual(titlesOf(pfp), ['Artist one', 'Topic nine']);
  assert.equal(pfp.$('.pfp-popover .pfp-live[role="status"]').textContent,
      'In the folder Art');
  assert.equal(pfp.$('.pfp-option-group'), null);

  // Nothing here: the other folders' pages, each named but the loose.
  type(pfp, 'loose');
  const group = pfp.$('.pfp-option-group-others');
  assert.equal(group.getAttribute('aria-label'), 'In other folders');
  assert.equal(group.querySelector('.pfp-option-group-label').textContent,
      'In other folders');
  assert.deepEqual(titlesOf(pfp), ['Loose A', 'Loose B', 'Loose ends']);
  assert.deepEqual([...group.querySelectorAll('.pfp-option-in')]
      .map(shownText), ['Tag gardening']);
  assert.equal(message(pfp), '');
  assert.equal(picked(pfp), 'Loose A');
  press(pfp, 'ArrowDown');
  press(pfp, 'ArrowDown');
  assert.equal(picked(pfp), 'Loose ends');
  press(pfp, 'Enter');
  assert.deepEqual(pfp.navigations,
      [{method: 'assign', url: `${SITE}/wiki_pages/howto:tag`}]);
});

test('typed in a folder, nothing there nor anywhere: one line says so',
    async () => {
      const pfp = await open();
      await openPanel(pfp, ROOT);
      optionsOf(pfp)[1].click();
      type(pfp, 'zzz');
      assert.deepEqual(titlesOf(pfp), []);
      assert.equal(message(pfp),
          'No pages in this folder or any other match the filter.');
      // Something here: the others are not looked at.
      type(pfp, 'one');
      assert.deepEqual(titlesOf(pfp), ['Artist one']);
      assert.equal(pfp.$('.pfp-option-group-others'), null);
    });

test('the New group: at the top every folder\'s, each named; in a ' +
    'folder its own only (final review FR5); a folder sums NEW and stale',
async () => {
  const now = Date.now();
  const pages = [
    ...SAMPLE.pages.slice(0, 2),
    {url: '/artists/1', title: 'Artist one', folderId: 'f-art',
      sortOrder: 100, watch: true},
    {url: '/forum_topics/9', title: 'Topic nine', folderId: 'f-art',
      sortOrder: 200},
    {url: '/posts/7', title: 'Gone post', folderId: 'f-art',
      sortOrder: 300},
    {url: '/posts?tags=c', title: 'Loose C', sortOrder: 2500, watch: true},
  ];
  const pfp = await open({
    folders: SAMPLE.folders,
    pages,
    states: {
      2: {watch: {seenId: 5, topId: 9, checkedAt: now}},
      4: {check: {checkedAt: now, deleted: true}},
      5: {watch: {seenId: 3, topId: 4, checkedAt: now}},
    },
  }, {url: `${SITE}/static/blank`});
  await openPanel(pfp, ['Artist one', 'Loose C', 'Loose A', 'Art',
    'Loose B', 'Loose C', 'Tag gardening']);
  const group = pfp.$('.pfp-option-group');
  assert.deepEqual([...group.querySelectorAll('.pfp-option-in')]
      .map(shownText), ['Art']);
  const art = optionsOf(pfp).find((option) =>
    option.classList.contains('pfp-option-folder'));
  assert.deepEqual([...art.querySelectorAll('.pfp-status')]
      .map((each) => each.textContent), ['1 NEW', '1 stale']);
  assert.equal(art.getAttribute('aria-label'),
      'Art, folder, 3 pages, 1 NEW, 1 stale');
  // Inside, the folder's own: its pages are not pushed out of sight.
  art.click();
  await waitFor(() => titlesOf(pfp).length === 4);
  assert.deepEqual(titlesOf(pfp),
      ['Artist one', 'Artist one', 'Topic nine', 'Gone post']);
  assert.equal(pfp.$('.pfp-option-group .pfp-option-in'), null,
      'the folder on view goes unnamed');
  assert.equal(picked(pfp), 'Artist one');
  // A folder with none: no group.
  press(pfp, 'ArrowLeft');
  optionsOf(pfp).find((option) =>
    option.textContent.includes('Tag gardening')).click();
  assert.equal(pfp.$('.pfp-option-group'), null);
});

test('a folder renamed while the panel is in it shows its new name',
    async () => {
      const pfp = await open();
      await openPanel(pfp, ROOT);
      press(pfp, 'ArrowDown');
      press(pfp, 'Enter');
      press(pfp, 'ArrowDown');
      await pfp.probe('renameFolder')(1, 'f-art', 'Artists');
      pfp.probe('notifyPagesChanged')();
      await waitFor(() => filter(pfp).placeholder === 'Filter Artists');
      assert.equal(path(pfp).querySelector('.pfp-popover-folder-name')
          .textContent, 'Artists');
      assert.equal(pfp.$('.pfp-popover-list').getAttribute('aria-label'),
          'Pages in the folder Artists');
      assert.equal(picked(pfp), 'Topic nine', 'the pick stays');
    });

test('the key hints wait for the list', async () => {
  const pfp = await open();
  press(pfp, 'KeyL', {shiftKey: true});
  assert.deepEqual(hints(pfp), [
    '↑↓ select', 'Enter open', 'ShiftEnter new tab', 'Esc close',
  ]);
  await waitFor(() => optionsOf(pfp).length);
  assert.deepEqual(hints(pfp).slice(0, 2), ['↑↓ select', '→ into folder']);
});

test('a folder removed while the panel is in it: the panel goes to the top',
    async () => {
      const pfp = await open();
      await openPanel(pfp, ROOT);
      press(pfp, 'ArrowDown');
      press(pfp, 'Enter');
      assert.equal(path(pfp).hidden, false);
      await pfp.probe('removeFolder')(1, 'f-art');
      pfp.probe('notifyPagesChanged')();
      await waitFor(() => titlesOf(pfp).join('|') ===
        'Loose A|Loose B|Tag gardening');
      assert.equal(path(pfp).hidden, true);
      assert.equal(filter(pfp).placeholder, 'Filter by title, memo or URL');
    });

test('in the drawer a folder adds a history entry: Back comes out of it, ' +
    'then closes the drawer', async () => {
  const pfp = await open(SAMPLE, {phone: true});
  const start = pfp.window.history.length;
  pfp.$('#main-menu .pfp-nav-panel').click();
  await waitFor(() => titlesOf(pfp).join('|') === ROOT.join('|'));
  assert.equal(pfp.window.history.length, start + 1);
  optionsOf(pfp)[1].click();
  assert.deepEqual(titlesOf(pfp), ['Artist one', 'Topic nine']);
  assert.equal(pfp.window.history.length, start + 2);
  assert.deepEqual(pfp.navigations, [], 'a folder is entered, not opened');
  pfp.window.history.back();
  await waitFor(() => titlesOf(pfp).join('|') === ROOT.join('|'));
  assert.ok(pfp.$('.pfp-drawer'), 'still open');
  pfp.window.history.back();
  await waitFor(() => pfp.$('.pfp-popover') === null);
  assert.deepEqual(pfp.navigations, []);
});

test('in the drawer All takes the folder\'s entry away; entering again ' +
    'adds it again', async () => {
  const pfp = await open(SAMPLE, {phone: true});
  let pops = 0;
  pfp.window.addEventListener('popstate', () => pops++);
  pfp.$('#main-menu .pfp-nav-panel').click();
  await waitFor(() => titlesOf(pfp).join('|') === ROOT.join('|'));
  optionsOf(pfp)[1].click();
  const start = pfp.window.history.length;
  path(pfp).querySelector('.pfp-popover-back').click();
  await waitFor(() => pops === 1);
  assert.deepEqual(titlesOf(pfp), ROOT);
  assert.equal(path(pfp).hidden, true);
  // Back now closes the drawer: the folder's entry is gone.
  optionsOf(pfp)[1].click();
  assert.equal(pfp.window.history.length, start, 'in place of the last');
  pfp.window.history.back();
  await waitFor(() => pops === 2);
  assert.deepEqual(titlesOf(pfp), ROOT);
  pfp.window.history.back();
  await waitFor(() => pfp.$('.pfp-popover') === null);
});

test('in the drawer, closing in a folder takes both entries away; a page ' +
    'opened from it takes the drawer\'s place', async () => {
  const closing = await open(SAMPLE, {phone: true});
  let pops = 0;
  closing.window.addEventListener('popstate', () => pops++);
  const start = closing.window.history.length;
  closing.$('#main-menu .pfp-nav-panel').click();
  await waitFor(() => titlesOf(closing).join('|') === ROOT.join('|'));
  optionsOf(closing)[1].click();
  closing.$('.pfp-popover-close').click();
  assert.equal(closing.$('.pfp-popover'), null);
  await waitFor(() => pops === 1);
  // Back where it started: opened again, it adds one entry on the page's.
  closing.$('#main-menu .pfp-nav-panel').click();
  assert.equal(closing.window.history.length, start + 1);
  await waitFor(() => titlesOf(closing).join('|') === ROOT.join('|'));
  closing.window.history.back();
  await waitFor(() => closing.$('.pfp-popover') === null);
  assert.deepEqual(closing.navigations, []);

  const pfp = await open(SAMPLE, {phone: true});
  let steps = 0;
  pfp.window.addEventListener('popstate', () => steps++);
  pfp.$('#main-menu .pfp-nav-panel').click();
  await waitFor(() => titlesOf(pfp).join('|') === ROOT.join('|'));
  optionsOf(pfp)[1].click();
  // Two taps before Back has taken the folder's entry away: once, to the
  // last one, in place of the drawer's own entry.
  optionsOf(pfp)[0].click();
  optionsOf(pfp)[1].click();
  await waitFor(() => pfp.navigations.length === 1);
  await settle(5);
  assert.deepEqual(pfp.navigations,
      [{method: 'replace', url: `${SITE}/forum_topics/9`}]);
  assert.equal(steps, 1, 'one step back first');
});

test('in the drawer, a panel opened in a folder has no entry of its own: ' +
    'Back closes it', async () => {
  const pfp = await open(SAMPLE, {phone: true,
    url: `${SITE}/forum_topics/9`});
  const start = pfp.window.history.length;
  pfp.$('#main-menu .pfp-nav-panel').click();
  await waitFor(() => titlesOf(pfp).join('|') === 'Artist one|Topic nine');
  assert.equal(pfp.window.history.length, start + 1);
  pfp.window.history.back();
  await waitFor(() => pfp.$('.pfp-popover') === null);
  // All there comes out without touching the history.
  pfp.$('#main-menu .pfp-nav-panel').click();
  await waitFor(() => titlesOf(pfp).join('|') === 'Artist one|Topic nine');
  const length = pfp.window.history.length;
  path(pfp).querySelector('.pfp-popover-back').click();
  assert.deepEqual(titlesOf(pfp), ROOT);
  assert.equal(pfp.window.history.length, length);
  pfp.window.history.back();
  await waitFor(() => pfp.$('.pfp-popover') === null);
});

/**
 * Clicks there, as a mouse or a finger does.
 * @return {!Event} The click.
 */
function clickAt(pfp, target, detail, x = 40, y = 120) {
  const event = new pfp.window.MouseEvent('click', {bubbles: true,
    cancelable: true, detail, clientX: x, clientY: y});
  target.dispatchEvent(event);
  return event;
}

test('a double click or tap on a folder goes into it and opens nothing; ' +
    'a held Enter opens nothing either', async () => {
  const pfp = await open();
  await openPanel(pfp, ROOT);
  const click = (target, detail, x, y) => clickAt(pfp, target, detail, x, y);
  click(optionsOf(pfp)[1], 1);
  assert.deepEqual(titlesOf(pfp), ['Artist one', 'Topic nine']);
  // The second click lands on the page the redraw put under it.
  assert.equal(click(optionsOf(pfp)[0], 2).defaultPrevented, true);
  assert.equal(picked(pfp), 'Artist one');
  // All, twice: out once, and nothing under the second opens.
  const all = path(pfp).querySelector('.pfp-popover-back');
  click(all, 1, 30, 60);
  assert.equal(click(optionsOf(pfp)[0], 2, 30, 60).defaultPrevented, true);
  assert.deepEqual(titlesOf(pfp), ROOT);
  await settle(5);
  assert.deepEqual(pfp.navigations, []);

  // Enter on a folder, held: its repeats open nothing.
  press(pfp, 'Enter');
  assert.deepEqual(titlesOf(pfp), ['Artist one', 'Topic nine']);
  assert.equal(press(pfp, 'Enter', {repeat: true}).defaultPrevented, true);
  await settle(5);
  assert.deepEqual(pfp.navigations, []);
  // A keyboard's click (detail 0) still opens at once: the link's own.
  assert.equal(click(optionsOf(pfp)[1], 0).defaultPrevented, false);
});

test('the second half of a double press that changed the folder presses ' +
    'nothing in the panel: not All, Close or Manage; a press elsewhere ' +
    'goes through (final review FR6)', async () => {
  const pfp = await open();
  await openPanel(pfp, ROOT);
  const click = (target, detail, x, y) => clickAt(pfp, target, detail, x, y);
  // Into Art, then a second press at that spot, on whatever is there.
  click(optionsOf(pfp)[1], 1);
  const all = path(pfp).querySelector('.pfp-popover-back');
  assert.equal(click(all, 2).defaultPrevented, true);
  assert.deepEqual(titlesOf(pfp), ['Artist one', 'Topic nine']);
  assert.equal(click(pfp.$('.pfp-popover-manage'), 2).defaultPrevented,
      true);
  // Within the time, but elsewhere: a press of its own.
  assert.equal(click(all, 1, 40, 300).defaultPrevented, false);
  assert.deepEqual(titlesOf(pfp), ROOT);
  // Out by All at its spot, and in again at once by a press elsewhere:
  // that one is not held for having come soon after.
  click(optionsOf(pfp)[1], 1, 40, 200);
  assert.deepEqual(titlesOf(pfp), ['Artist one', 'Topic nine']);
  await settle(5);
  assert.deepEqual(pfp.navigations, []);

  // The drawer's Close.
  const drawer = await open(SAMPLE, {phone: true});
  await openDrawer(drawer);
  clickAt(drawer, optionsOf(drawer)[1], 1);
  const close = drawer.$('.pfp-popover-close');
  assert.equal(clickAt(drawer, close, 2).defaultPrevented, true);
  assert.ok(drawer.$('.pfp-drawer'), 'still open');
  clickAt(drawer, close, 1, 300, 20);
  assert.equal(drawer.$('.pfp-popover'), null);
});

test('past the rows shown, a folder is found by its name: listed first ' +
    'when typed, and entered with the filter cleared', async () => {
  const folders = Array.from({length: 60}, (_, i) => ({
    id: `f-${i}`, name: `Folder ${i}`, sortOrder: 10000 + i * 1000,
  }));
  const pfp = await open({folders, pages: [
    {url: '/posts?tags=a', title: 'Loose A', sortOrder: 1000},
    {url: '/artists/1', title: 'Folder 55 artist', folderId: 'f-55',
      sortOrder: 100},
  ]});
  press(pfp, 'KeyL', {shiftKey: true});
  await waitFor(() => optionsOf(pfp).length === 50);
  assert.equal(message(pfp), '…and 11 more (refine the filter)');
  type(pfp, 'folder 55');
  assert.deepEqual(titlesOf(pfp), ['Folder 55', 'Folder 55 artist']);
  assert.ok(optionsOf(pfp)[0].classList.contains('pfp-option-folder'));
  press(pfp, 'Enter');
  assert.equal(filter(pfp).value, '');
  assert.deepEqual(titlesOf(pfp), ['Folder 55 artist']);
  assert.equal(pfp.$('.pfp-popover .pfp-live[role="status"]').textContent,
      'Folder 55: 1 page');
  press(pfp, 'ArrowLeft');
  assert.equal(pfp.$('.pfp-popover .pfp-live[role="status"]').textContent,
      'All pages');
});

test('in a folder, Manage goes to the folder on the list page', async () => {
  const pfp = await open();
  await openPanel(pfp, ROOT);
  const manage = pfp.$('.pfp-popover-manage');
  assert.equal(manage.getAttribute('href'), '/favorite_pages');
  press(pfp, 'ArrowDown');
  press(pfp, 'Enter');
  assert.equal(manage.getAttribute('href'), '/favorite_pages?folder=f-art');
  assert.equal(manage.textContent, 'Manage (2) →');
  press(pfp, 'ArrowLeft');
  assert.equal(manage.getAttribute('href'), '/favorite_pages');
  assert.equal(manage.textContent, 'Manage (4) →');
});

test('a pinned folder comes first and shows its pin; the page being ' +
    'viewed at the top says so too', async () => {
  const pfp = await open({
    folders: [{...SAMPLE.folders[0], pinned: true}, SAMPLE.folders[1]],
    pages: SAMPLE.pages,
  }, {url: `${SITE}/posts?tags=b`});
  await openPanel(pfp, ['Art', 'Loose A', 'Loose B', 'Tag gardening']);
  const art = optionsOf(pfp)[0];
  assert.ok(art.querySelector('.pfp-option-pin:not(.pfp-option-pin-off)'));
  assert.ok(pfp.$('.pfp-popover-list.pfp-has-pinned'));
  assert.equal(picked(pfp), 'Loose B');
  assert.equal(optionsOf(pfp)[2].querySelector('.pfp-option-here')
      .textContent, 'This page');
});

test('a folder merged away while the panel is in it: the panel follows ' +
    'it into the folder it went into', async () => {
  const pfp = await open();
  await openPanel(pfp, ROOT);
  press(pfp, 'ArrowDown');
  press(pfp, 'Enter');
  const requestToPromise = pfp.probe('requestToPromise');
  await pfp.probe('withStore')('folders', 'readwrite', async (store) => {
    const art = await requestToPromise(store.get('f-art'));
    await requestToPromise(store.put({...art, name: '', deletedAt: Date.now(),
      mergedInto: 'f-tags'}));
  });
  pfp.probe('notifyPagesChanged')();
  await waitFor(() => filter(pfp).placeholder === 'Filter Tag gardening');
  assert.deepEqual(titlesOf(pfp), ['Artist one', 'Topic nine']);
  assert.equal(live(pfp), 'In the folder Tag gardening');
});

test('in the drawer, a folder removed while the panel is in it takes its ' +
    'entry away: the next Back closes the drawer', async () => {
  const pfp = await open(SAMPLE, {phone: true});
  let pops = 0;
  pfp.window.addEventListener('popstate', () => pops++);
  pfp.$('#main-menu .pfp-nav-panel').click();
  await waitFor(() => titlesOf(pfp).join('|') === ROOT.join('|'));
  optionsOf(pfp)[1].click();
  await pfp.probe('removeFolder')(1, 'f-art');
  pfp.probe('notifyPagesChanged')();
  await waitFor(() => pops === 1);
  assert.deepEqual(titlesOf(pfp), ['Loose A', 'Loose B', 'Tag gardening']);
  assert.equal(live(pfp), 'That folder is not there any more. All pages');
  assert.ok(pfp.$('.pfp-drawer'));
  pfp.window.history.back();
  await waitFor(() => pfp.$('.pfp-popover') === null);
});

test('in the drawer, presses quicker than the history keep its count: ' +
    'All twice, and Back jumping two entries', async () => {
  // All, then Close before All's popstate, is checked in headless Chrome:
  // jsdom works out every queued traversal from where the history stood
  // before any of them ran, so two backs asked at once go back one.
  const pfp = await open(SAMPLE, {phone: true});
  let pops = 0;
  pfp.window.addEventListener('popstate', () => pops++);
  const start = pfp.window.history.length;
  const openDrawer = async () => {
    pfp.$('#main-menu .pfp-nav-panel').click();
    await waitFor(() => titlesOf(pfp).join('|') === ROOT.join('|'));
  };
  const all = () => path(pfp).querySelector('.pfp-popover-back').click();

  // All twice: out of the folder once, the drawer open.
  await openDrawer();
  optionsOf(pfp)[1].click();
  all();
  all();
  await waitFor(() => pops === 1);
  await settle(5);
  assert.ok(pfp.$('.pfp-drawer'));
  assert.deepEqual(titlesOf(pfp), ROOT);
  pfp.window.history.back();
  await waitFor(() => pfp.$('.pfp-popover') === null);
  await waitFor(() => pops === 2);

  // Back's long press, two entries at once: closed, nothing more taken.
  await openDrawer();
  optionsOf(pfp)[1].click();
  assert.deepEqual(titlesOf(pfp), ['Artist one', 'Topic nine']);
  pfp.window.history.go(-2);
  await waitFor(() => pfp.$('.pfp-popover') === null);
  await settle(5);
  assert.equal(pops, 3);
  await openDrawer();
  assert.equal(pfp.window.history.length, start + 1, 'back where it began');
  assert.deepEqual(pfp.navigations, []);
});

/** Opens the drawer and waits for the top of the list. */
async function openDrawer(pfp) {
  pfp.$('#main-menu .pfp-nav-panel').click();
  await waitFor(() => titlesOf(pfp).join('|') === ROOT.join('|'));
}

test('in the drawer, Forward after Back goes into the folder again, and ' +
    'Back comes out of it again; a folder gone meanwhile is stepped over ' +
    '(final review FR22, FR25)', async () => {
  const pfp = await open(SAMPLE, {phone: true});
  let pops = 0;
  pfp.window.addEventListener('popstate', () => pops++);
  await openDrawer(pfp);
  optionsOf(pfp)[1].click();
  pfp.window.history.back();
  await waitFor(() => pops === 1);
  assert.deepEqual(titlesOf(pfp), ROOT);
  assert.equal(live(pfp), 'All pages');
  pfp.window.history.forward();
  await waitFor(() => pops === 2);
  assert.deepEqual(titlesOf(pfp), ['Artist one', 'Topic nine']);
  assert.equal(live(pfp), 'Art: 2 pages');
  assert.equal(path(pfp).hidden, false);
  pfp.window.history.back();
  await waitFor(() => pops === 3);
  assert.deepEqual(titlesOf(pfp), ROOT);

  // Removed while Back had taken the panel out of it: Forward lands on
  // its entry and goes back over it, so the next Back closes the drawer.
  await pfp.probe('removeFolder')(1, 'f-art');
  pfp.probe('notifyPagesChanged')();
  await waitFor(() => titlesOf(pfp).length === 3);
  pfp.window.history.forward();
  await waitFor(() => pops === 5);
  assert.deepEqual(titlesOf(pfp), ['Loose A', 'Loose B', 'Tag gardening']);
  assert.ok(pfp.$('.pfp-drawer'));
  pfp.window.history.back();
  await waitFor(() => pfp.$('.pfp-popover') === null);
  assert.deepEqual(pfp.navigations, []);
});

test('in the drawer, All pressed while a page opens from a folder does ' +
    'nothing: the page still takes the drawer\'s place (final review FR22)',
async () => {
  const pfp = await open(SAMPLE, {phone: true});
  let pops = 0;
  pfp.window.addEventListener('popstate', () => pops++);
  await openDrawer(pfp);
  optionsOf(pfp)[1].click();
  optionsOf(pfp)[0].click();
  path(pfp).querySelector('.pfp-popover-back').click();
  press(pfp, 'ArrowLeft', {target: filter(pfp)});
  assert.deepEqual(titlesOf(pfp), ['Artist one', 'Topic nine']);
  await waitFor(() => pfp.navigations.length === 1);
  await settle(5);
  assert.deepEqual(pfp.navigations,
      [{method: 'replace', url: `${SITE}/artists/1`}]);
  assert.equal(pops, 1);
});

test('in the drawer, a second tap while the first page loads takes the ' +
    'drawer\'s place too: no dead Back (final review FR22)', async () => {
  const pfp = await open(SAMPLE, {phone: true});
  const start = pfp.window.history.length;
  await openDrawer(pfp);
  optionsOf(pfp)[0].click();
  // Before, the browser's own: a new entry over the drawer's.
  const tap = clickAt(pfp, optionsOf(pfp)[2], 1, 40, 300);
  assert.equal(tap.defaultPrevented, true);
  await settle(5);
  assert.deepEqual(pfp.navigations, [
    {method: 'replace', url: `${SITE}/posts?tags=a`},
    {method: 'replace', url: `${SITE}/posts?tags=b`},
  ]);
  assert.equal(pfp.window.history.length, start + 1);
});

test('→ goes into the folder picked only from the end of the text; with ' +
    'the caret inside, it moves the caret (final review FR23)', async () => {
  const pfp = await open();
  await openPanel(pfp, ROOT);
  filter(pfp).focus();
  type(pfp, 'art');
  assert.equal(picked(pfp), 'Art');
  filter(pfp).setSelectionRange(1, 1);
  assert.equal(press(pfp, 'ArrowRight').defaultPrevented, false);
  assert.equal(filter(pfp).value, 'art');
  assert.equal(path(pfp).hidden, true);
  // A selection is not the end either.
  filter(pfp).setSelectionRange(0, 3);
  assert.equal(press(pfp, 'ArrowRight').defaultPrevented, false);
  assert.equal(path(pfp).hidden, true);
  filter(pfp).setSelectionRange(3, 3);
  assert.equal(press(pfp, 'ArrowRight').defaultPrevented, true);
  assert.equal(filter(pfp).value, '');
  assert.deepEqual(titlesOf(pfp), ['Artist one', 'Topic nine']);
});

test('a double click on a folder whose second half lands on the backdrop, ' +
    'the panel having shrunk, closes nothing (review of FR6)', async () => {
  const pfp = await open();
  await openPanel(pfp, ROOT);
  clickAt(pfp, optionsOf(pfp)[1], 1);
  const backdrop = pfp.$('.pfp-popover-overlay');
  const pressBackdrop = (detail, x = 40, y = 120) => {
    backdrop.dispatchEvent(new pfp.window.MouseEvent('pointerdown',
        {bubbles: true, clientX: x, clientY: y}));
    return clickAt(pfp, backdrop, detail, x, y);
  };
  pressBackdrop(2);
  assert.ok(pfp.$('.pfp-popover'), 'still open');
  assert.deepEqual(titlesOf(pfp), ['Artist one', 'Topic nine']);
  // Elsewhere, it closes as ever.
  pressBackdrop(1, 600, 700);
  assert.equal(pfp.$('.pfp-popover'), null);
});

test('in the drawer, All and other folders do nothing once a page from a ' +
    'folder has taken the drawer\'s place and loads (review of FR22)',
async () => {
  const pfp = await open(SAMPLE, {phone: true});
  let pops = 0;
  pfp.window.addEventListener('popstate', () => pops++);
  await openDrawer(pfp);
  optionsOf(pfp)[1].click();
  optionsOf(pfp)[0].click();
  await waitFor(() => pfp.navigations.length === 1);
  const length = pfp.window.history.length;
  // The page loads; All and a folder tapped meanwhile.
  path(pfp).querySelector('.pfp-popover-back').click();
  press(pfp, 'ArrowLeft', {target: filter(pfp)});
  type(pfp, 'tag');
  press(pfp, 'Enter', {target: filter(pfp)});
  await settle(5);
  assert.equal(pops, 1);
  assert.equal(pfp.window.history.length, length);
  assert.deepEqual(pfp.navigations,
      [{method: 'replace', url: `${SITE}/artists/1`}]);
  assert.ok(pfp.$('.pfp-drawer'));
});

test('in the drawer, Forward into a folder merged away since goes into ' +
    'the one it went into (review of FR22)', async () => {
  const pfp = await open(SAMPLE, {phone: true});
  let pops = 0;
  pfp.window.addEventListener('popstate', () => pops++);
  await openDrawer(pfp);
  optionsOf(pfp)[1].click();
  pfp.window.history.back();
  await waitFor(() => pops === 1);
  const requestToPromise = pfp.probe('requestToPromise');
  await pfp.probe('withStore')('folders', 'readwrite', async (store) => {
    const art = await requestToPromise(store.get('f-art'));
    await requestToPromise(store.put({...art, name: '', deletedAt: Date.now(),
      mergedInto: 'f-tags'}));
  });
  pfp.probe('notifyPagesChanged')();
  await waitFor(() => titlesOf(pfp).length === 3);
  pfp.window.history.forward();
  await waitFor(() => pops === 2);
  await settle(5);
  assert.equal(filter(pfp).placeholder, 'Filter Tag gardening');
  assert.deepEqual(titlesOf(pfp), ['Artist one', 'Topic nine']);
  assert.equal(live(pfp), 'Tag gardening: 2 pages');
  pfp.window.history.back();
  await waitFor(() => pops === 3);
  assert.deepEqual(titlesOf(pfp), ['Loose A', 'Loose B', 'Tag gardening']);
});

test('typed in a folder, another folder\'s name lists that folder first ' +
    'under "In other folders"; entered, Back and Forward know it (review ' +
    'of FR11)', async () => {
  const pfp = await open(SAMPLE, {phone: true});
  let pops = 0;
  pfp.window.addEventListener('popstate', () => pops++);
  await openDrawer(pfp);
  optionsOf(pfp)[1].click();
  type(pfp, 'garden');
  const group = pfp.$('.pfp-option-group-others');
  assert.ok(group);
  assert.deepEqual(titlesOf(pfp), ['Tag gardening']);
  assert.ok(optionsOf(pfp)[0].classList.contains('pfp-option-folder'));
  press(pfp, 'Enter', {target: filter(pfp)});
  assert.equal(filter(pfp).placeholder, 'Filter Tag gardening');
  assert.equal(filter(pfp).value, '');
  pfp.window.history.back();
  await waitFor(() => pops === 1);
  assert.deepEqual(titlesOf(pfp), ROOT);
  pfp.window.history.forward();
  await waitFor(() => pops === 2);
  assert.equal(filter(pfp).placeholder, 'Filter Tag gardening');
});
