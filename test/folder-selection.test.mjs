/**
 * The list page's selection with folders (feature F, F.5c): Move to
 * folder… and Export selected… for the ticked pages (F-15, F-16), Share in
 * the list's order, and Shift+click across the rows on view (F-18).
 */
import {test, after} from 'node:test';
import assert from 'node:assert/strict';
import {
  BASE_TIME, LIST_URL, NOT_FOUND, SITE, blobText, danbooruBody, loadScript,
  pageReady, plain, pointer, seededDatabase, settle, storedRecords, waitFor,
} from './harness.mjs';

const opened = [];
after(async () => {
  await settle(20);
  for (const pfp of opened) pfp.close();
});

async function seedFolders(indexedDB, folders) {
  const seeder = loadScript({url: `${SITE}/static/blank`, indexedDB});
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
}

async function openList({pages = [], folders = []}, options = {}) {
  const indexedDB = await seededDatabase(pages);
  await seedFolders(indexedDB, folders);
  const pfp = loadScript({
    url: LIST_URL,
    title: 'Page not found | Danbooru',
    body: danbooruBody(NOT_FOUND),
    // The page's own checks never answer, so no page reads as stale.
    fetch: () => new Promise(() => {}),
    confirm: true,
    ...options,
    indexedDB,
  });
  opened.push(pfp);
  await pageReady(pfp);
  await waitFor(() => pfp.$('.pfp-list > *'));
  return pfp;
}

const SAMPLE = {
  folders: [
    {id: 'f-art', name: 'Art', sortOrder: 1500},
    {id: 'f-tags', name: 'Tag gardening', sortOrder: 3500},
  ],
  pages: [
    {url: '/posts?tags=a', title: 'Loose A', sortOrder: 1000, memo: 'a'},
    {url: '/posts?tags=b', title: 'Loose B', sortOrder: 2000},
    {url: '/posts?tags=c', title: 'Loose C', sortOrder: 3000},
    {url: '/artists/1', title: 'Artist one', folderId: 'f-art',
      sortOrder: 100},
    {url: '/forum_topics/9', title: 'Topic nine', folderId: 'f-art',
      sortOrder: 200},
    {url: '/wiki_pages/howto:tag', title: 'Tag wiki', folderId: 'f-tags',
      sortOrder: 50},
  ],
};

const rowsOf = (pfp) => pfp.$$('.pfp-row');
const labelOf = (row) => row.classList.contains('pfp-folder-row') ?
  `[${row.querySelector('.pfp-folder-link').textContent}]` :
  row.querySelector('.pfp-col-title > a').textContent;
const labels = (pfp) => rowsOf(pfp).map(labelOf);
const rowOf = (pfp, label) => rowsOf(pfp).find((row) =>
  labelOf(row) === label);
const tickOf = (pfp, label) => rowOf(pfp, label).querySelector('.pfp-select');
const ticked = (pfp) => pfp.$$('.pfp-row-selected').map(labelOf);
const toast = (pfp) => pfp.$('#pfp-toast')?.textContent ?? '';
const dialog = (pfp) => pfp.$('.pfp-dialog:not(.pfp-confirm)');
const countLine = (pfp) => pfp.$('.pfp-count-wide').textContent;

function type(pfp, field, value) {
  field.value = value;
  field.dispatchEvent(new pfp.window.Event('input', {bubbles: true}));
}

/** A click on a row's tick, with Shift held or not. */
function clickTick(pfp, label, shiftKey = false) {
  tickOf(pfp, label).dispatchEvent(new pfp.window.MouseEvent('click',
      {bubbles: true, cancelable: true, shiftKey}));
}

function pick(pfp, text) {
  [...dialog(pfp).querySelectorAll('.pfp-folder-picks label')]
      .find((label) => label.querySelector('.pfp-pick-name').textContent ===
        text)
      .querySelector('input').click();
}

test('the selection line offers Move to folder… and Export selected…, ' +
    'beside Remove selected and Clear', async () => {
  const pfp = await openList(SAMPLE);
  assert.equal(pfp.$('.pfp-bulk-actions').hidden, true);
  clickTick(pfp, 'Loose A');
  assert.equal(pfp.$('.pfp-bulk-actions').hidden, false);
  assert.deepEqual(pfp.$$('.pfp-bulk-actions button').map((button) =>
    button.getAttribute('aria-label') ?? button.textContent), [
    'Move to folder…', 'Export selected…', 'Remove selected', 'Clear',
    'More actions for the selection',
  ]);
});

test('Move to folder… for the selection moves the ticked pages in the ' +
    'list\'s order and clears the selection', async () => {
  const pfp = await openList(SAMPLE);
  clickTick(pfp, 'Loose C');
  clickTick(pfp, 'Loose A');
  pfp.$('.pfp-move-selected').click();
  await waitFor(() => dialog(pfp));
  assert.equal(dialog(pfp).querySelector('.pfp-move-what').textContent,
      '2 saved pages');
  assert.equal(dialog(pfp).querySelector('.pfp-pick-here')
      .closest('label').textContent, 'No folder (Unfiled)(now)');
  pick(pfp, 'Art');
  dialog(pfp).querySelector('.button-primary').click();
  await waitFor(() => toast(pfp) === 'Moved 2 saved pages to "Art".Undo');
  await waitFor(() => labels(pfp).length === 3);
  assert.deepEqual(labels(pfp), ['[Art]', 'Loose B', '[Tag gardening]']);
  assert.deepEqual(ticked(pfp), []);
  assert.equal(pfp.$('.pfp-bulk-actions').hidden, true);
  rowOf(pfp, '[Art]').querySelector('.pfp-folder-link').click();
  await waitFor(() => labels(pfp).length === 4);
  assert.deepEqual(labels(pfp),
      ['Loose A', 'Loose C', 'Artist one', 'Topic nine'],
      'at the top of the folder, in the order they stood');
});

test('pages from several folders offer every folder', async () => {
  const pfp = await openList(SAMPLE);
  type(pfp, pfp.$('.pfp-filter'), 'o');
  await waitFor(() => labels(pfp).includes('Artist one'));
  clickTick(pfp, 'Artist one');
  clickTick(pfp, 'Loose A');
  pfp.$('.pfp-move-selected').click();
  await waitFor(() => dialog(pfp));
  assert.equal(dialog(pfp).querySelector('.pfp-pick-here'), null);
  assert.ok([...dialog(pfp).querySelectorAll('.pfp-folder-picks input')]
      .every((radio) => !radio.disabled));
});

test('Export selected… is a Share of the ticked pages, in the list\'s ' +
    'order, memos on request', async () => {
  const pfp = await openList(SAMPLE);
  clickTick(pfp, 'Loose C');
  clickTick(pfp, 'Loose A');
  pfp.$('.pfp-export-selected').click();
  await waitFor(() => dialog(pfp));
  assert.equal(dialog(pfp).querySelector('.pfp-dialog-heading').textContent,
      'Export selected');
  assert.equal(dialog(pfp).querySelector('input[name=kind]'), null,
      'no Backup: that is the whole list');
  assert.equal(pfp.$('.pfp-export-summary').textContent,
      '2 saved pages, without memos.');
  pfp.$('input[name="memos"]').click();
  assert.equal(pfp.$('.pfp-export-summary').textContent,
      '2 saved pages, with memos.');
  [...dialog(pfp).querySelectorAll('button')]
      .find((button) => button.textContent === 'Download').click();
  const data = JSON.parse(await blobText(pfp, pfp.blobs[0]));
  assert.equal(data.kind, 'share');
  assert.deepEqual(data.pages, [
    {url: `${SITE}/posts?tags=a`, title: 'Loose A', memo: 'a'},
    {url: `${SITE}/posts?tags=c`, title: 'Loose C', memo: ''},
  ]);
  assert.equal('user_id' in data, false);
  assert.equal(ticked(pfp).length, 2, 'the selection stays');
});

test('Export selected… after "Select all N" takes every match, on any ' +
    'list page', async () => {
  const pages = Array.from({length: 25}, (unused, i) => ({
    url: `/posts?tags=t${i}`,
    title: `Page ${String(i).padStart(2, '0')}`,
    sortOrder: (i + 1) * 1000,
  }));
  const pfp = await openList({pages});
  pfp.$('.pfp-select-all').click();
  pfp.$('.pfp-select-banner .pfp-link-button').click();
  assert.equal(countLine(pfp), 'All 25 saved pages selected');
  pfp.$('.pfp-export-selected').click();
  await waitFor(() => dialog(pfp));
  assert.equal(pfp.$('.pfp-export-summary').textContent,
      '25 saved pages, without memos.');
  [...dialog(pfp).querySelectorAll('button')]
      .find((button) => button.textContent === 'Download').click();
  const data = JSON.parse(await blobText(pfp, pfp.blobs[0]));
  assert.deepEqual(data.pages.map((page) => page.title),
      pages.map((page) => page.title));
});

test('a whole Share lists each folder\'s pages where the folder stands',
    async () => {
      const pfp = await openList(SAMPLE);
      const data = plain(pfp.probe('exportData')(
          {id: 1, name: 'tester'}, await storedRecords(pfp),
          {kind: 'share', includeMemos: false},
          await pfp.probe('listAllFolders')(1)));
      assert.deepEqual(data.pages.map((page) => page.title), ['Loose A',
        'Artist one', 'Topic nine', 'Loose B', 'Loose C', 'Tag wiki']);
      assert.ok(data.pages.every((page) => !('folderId' in page)));
    });

test('a folder has a tick: with one ticked Move to folder… is off, and ' +
    'Export selected…, Remove selected and Clear stay (user request, ' +
    '2026-12-05)', async () => {
  const pfp = await openList(SAMPLE);
  clickTick(pfp, '[Art]');
  assert.equal(countLine(pfp), '1 folder selected');
  assert.equal(pfp.$('.pfp-move-selected').disabled, true);
  assert.match(pfp.$('.pfp-move-selected').title, /folder cannot go/);
  for (const name of ['export-selected', 'remove-selected',
    'clear-selection']) {
    assert.equal(pfp.$(`.pfp-${name}`).disabled, false, name);
  }
  clickTick(pfp, 'Loose B');
  assert.equal(countLine(pfp), '1 folder and 1 saved page selected');
  assert.equal(pfp.$('.pfp-move-selected').disabled, true);
  clickTick(pfp, '[Art]');
  assert.equal(countLine(pfp), '1 saved page selected');
  assert.equal(pfp.$('.pfp-move-selected').disabled, false);
  // In a folder only pages show, as before.
  rowOf(pfp, '[Art]').querySelector('.pfp-folder-link').click();
  await waitFor(() => labels(pfp).length === 2);
  assert.deepEqual(labels(pfp), ['Artist one', 'Topic nine']);
});

/** Picks an item of the ▾ menu by the select-all box. */
function pickKind(pfp, label) {
  pfp.$('.pfp-select-kind').click();
  [...pfp.$$('.pfp-menu .pfp-menu-item')]
      .find((item) => item.textContent === label).click();
}

test('the ▾ by the select-all box picks pages only or folders only, ' +
    'where folders and pages share the rows (user request, 2026-12-05)',
async () => {
  const pfp = await openList(SAMPLE);
  const kind = pfp.$('.pfp-select-kind');
  assert.equal(kind.hidden, false);
  kind.click();
  assert.deepEqual(pfp.$$('.pfp-menu .pfp-menu-item').map((item) =>
    item.textContent), ['Pages only', 'Folders only']);
  kind.click();
  assert.equal(pfp.$('.pfp-menu'), null, 'a second press closes it');

  pickKind(pfp, 'Pages only');
  assert.deepEqual(ticked(pfp), ['Loose A', 'Loose B', 'Loose C']);
  assert.equal(countLine(pfp), '3 saved pages selected');
  assert.equal(pfp.$('.pfp-move-selected').disabled, false);
  assert.equal(pfp.$('.pfp-select-all').indeterminate, true);
  // The box from there ticks every row, then none.
  pfp.$('.pfp-select-all').click();
  assert.equal(countLine(pfp), '2 folders and 3 saved pages selected');
  pfp.$('.pfp-select-all').click();
  assert.deepEqual(ticked(pfp), []);

  // Folders only takes the place of what was ticked.
  clickTick(pfp, 'Loose B');
  pickKind(pfp, 'Folders only');
  assert.deepEqual(ticked(pfp), ['[Art]', '[Tag gardening]']);
  // The box from an indeterminate state ticks every row, then none.
  pfp.$('.pfp-select-all').click();
  assert.equal(ticked(pfp).length, 5);
  pfp.$('.pfp-select-all').click();
  assert.deepEqual(ticked(pfp), []);
  assert.equal(pfp.$('.pfp-bulk-actions').hidden, true);

  // In a folder, only pages: no ▾.
  rowOf(pfp, '[Art]').querySelector('.pfp-folder-link').click();
  await waitFor(() => labels(pfp).length === 2);
  assert.equal(pfp.$('.pfp-select-kind').hidden, true);
});

test('with no folder the ▾ is not there', async () => {
  const pfp = await openList({pages: SAMPLE.pages.filter((page) =>
    !page.folderId)});
  assert.equal(pfp.$('.pfp-select-kind').hidden, true);
});

test('"Select all N" after Pages only takes every page that matches, and ' +
    'no folder', async () => {
  const pages = Array.from({length: 25}, (unused, i) => ({
    url: `/posts?tags=t${i}`, title: `Page ${String(i).padStart(2, '0')}`,
    sortOrder: (i + 2) * 1000,
  }));
  const pfp = await openList({pages, folders: [{id: 'f-art', name: 'Art',
    sortOrder: 1000}]});
  pickKind(pfp, 'Pages only');
  assert.equal(pfp.$('.pfp-select-banner').hidden, false);
  assert.equal(pfp.$('.pfp-select-banner').textContent,
      'All 19 saved pages on this list page are selected. ' +
      'Select all 25 saved pages');
  pfp.$('.pfp-select-banner .pfp-link-button').click();
  assert.equal(countLine(pfp), 'All 25 saved pages selected');
  assert.equal(pfp.$('.pfp-count-narrow').textContent, '25 / 25');
  assert.equal(pfp.$('.pfp-move-selected').disabled, false);
  pfp.$('.pfp-move-selected').click();
  await waitFor(() => dialog(pfp));
  assert.equal(dialog(pfp).querySelector('.pfp-move-what').textContent,
      '25 saved pages');
});

test('Export selected… takes a folder\'s pages, in its order, where it ' +
    'stands, never the folder', async () => {
  const pfp = await openList(SAMPLE);
  clickTick(pfp, 'Loose C');
  clickTick(pfp, '[Art]');
  pfp.$('.pfp-export-selected').click();
  await waitFor(() => dialog(pfp));
  assert.equal(pfp.$('.pfp-export-summary').textContent,
      '3 saved pages, without memos.');
  [...dialog(pfp).querySelectorAll('button')]
      .find((button) => button.textContent === 'Download').click();
  const data = JSON.parse(await blobText(pfp, pfp.blobs[0]));
  assert.deepEqual(data.pages.map((page) => page.title),
      ['Artist one', 'Topic nine', 'Loose C']);
  assert.ok(data.pages.every((page) => !('folderId' in page)));
});

test('Export selected… of empty folders says so', async () => {
  const pfp = await openList({...SAMPLE, folders: [...SAMPLE.folders,
    {id: 'f-none', name: 'Empty', sortOrder: 5000}]});
  clickTick(pfp, '[Empty]');
  pfp.$('.pfp-export-selected').click();
  await waitFor(() => toast(pfp) === 'No saved pages in the folders ticked.');
  assert.equal(dialog(pfp), null);
});

test('Remove selected with one folder ticked asks as its own Remove does',
    async () => {
      const pfp = await openList(SAMPLE);
      clickTick(pfp, '[Art]');
      pfp.$('.pfp-remove-selected').click();
      await waitFor(() => toast(pfp).startsWith('Removed'));
      assert.deepEqual(pfp.dialogs.map((d) => d.message),
          ['Remove the folder "Art" and the 2 saved pages in it?']);
      assert.equal(toast(pfp),
          'Removed the folder "Art" and 2 saved pages.Undo');
      await waitFor(() => labels(pfp).length === 4);
      assert.deepEqual(ticked(pfp), []);
    });

test('Remove selected with folders and pages removes the folders, the ' +
    'pages in them and the pages ticked, in one go, and Undo puts all back',
async () => {
  const pfp = await openList(SAMPLE);
  clickTick(pfp, '[Art]');
  clickTick(pfp, 'Loose B');
  clickTick(pfp, '[Tag gardening]');
  pfp.$('.pfp-remove-selected').click();
  await waitFor(() => toast(pfp).startsWith('Removed'));
  assert.deepEqual(pfp.dialogs.map((d) => d.message),
      ['Remove 2 folders and 4 saved pages?']);
  assert.equal(toast(pfp), 'Removed 2 folders and 4 saved pages.Undo');
  await waitFor(() => labels(pfp).length === 2);
  assert.deepEqual(labels(pfp), ['Loose A', 'Loose C']);
  const records = await storedRecords(pfp);
  const gone = records.filter((record) => record.deletedAt);
  assert.equal(gone.length, 4);
  assert.equal(new Set(gone.map((record) => record.deletedAt)).size, 1,
      'one removal, at one time');
  const folders = plain(await pfp.probe('listFolders')(1));
  assert.deepEqual(folders, []);

  [...pfp.$('#pfp-toast').querySelectorAll('button')]
      .find((button) => button.textContent === 'Undo').click();
  await waitFor(() => toast(pfp) === 'Put back 2 folders and 4 saved pages.');
  await waitFor(() => labels(pfp).length === 5);
  assert.deepEqual(labels(pfp),
      ['Loose A', '[Art]', 'Loose B', 'Loose C', '[Tag gardening]']);
  const back = await storedRecords(pfp);
  assert.equal(back.find((r) => r.title === 'Artist one').folderId, 'f-art');
  assert.equal(back.find((r) => r.title === 'Tag wiki').folderId, 'f-tags');
});

test('a ticked folder removed elsewhere while the question is open is ' +
    'passed over, and the toast names only what went', async () => {
  const pfp = await openList(SAMPLE, {confirm: 'manual'});
  clickTick(pfp, '[Art]');
  clickTick(pfp, 'Loose B');
  pfp.$('.pfp-remove-selected').click();
  await waitFor(() => pfp.$('.pfp-confirm'));
  // Another tab, or a sync, removes the folder meanwhile.
  await pfp.probe('removeFolder')(1, 'f-art');
  pfp.$('.pfp-confirm .pfp-dialog-buttons button').click();
  await waitFor(() => toast(pfp).startsWith('Removed'));
  assert.equal(toast(pfp), 'Removed 1 saved page.Undo');
});

test('Undo of folders and pages puts back what is as the removal left it, ' +
    'and says what changed', async () => {
  const pfp = await openList(SAMPLE);
  clickTick(pfp, '[Art]');
  clickTick(pfp, 'Loose B');
  pfp.$('.pfp-remove-selected').click();
  await waitFor(() => toast(pfp).startsWith('Removed'));
  // A sync writes over one of the folder's removed pages.
  const topic = (await storedRecords(pfp))
      .find((record) => record.url.endsWith('/forum_topics/9'));
  const requestToPromise = pfp.probe('requestToPromise');
  await pfp.probe('withStore')('pages', 'readwrite', (store) =>
    requestToPromise(store.put({...topic, updatedAt: topic.updatedAt + 5})));
  [...pfp.$('#pfp-toast').querySelectorAll('button')]
      .find((button) => button.textContent === 'Undo').click();
  await waitFor(() => toast(pfp).startsWith('Put back'));
  assert.equal(toast(pfp), 'Put back 1 folder and 2 of 3 saved pages. ' +
      'The others changed since they were removed.');
  await waitFor(() => labels(pfp).includes('[Art]'));
  const back = await storedRecords(pfp);
  assert.equal(back.find((r) => r.title === 'Artist one').deletedAt, null);
  assert.ok(back.find((r) => r.url.endsWith('/forum_topics/9')).deletedAt);
});

test('a filter that lists a folder and a page in it removes the page once',
    async () => {
      const pfp = await openList(SAMPLE, {confirm: 'manual'});
      type(pfp, pfp.$('.pfp-filter'), 'art');
      await waitFor(() => labels(pfp).includes('[Art]') &&
        labels(pfp).includes('Artist one'));
      clickTick(pfp, '[Art]');
      clickTick(pfp, 'Artist one');
      pfp.$('.pfp-remove-selected').click();
      await waitFor(() => pfp.$('.pfp-confirm'));
      assert.equal(pfp.$('.pfp-confirm-text').textContent,
          'Remove the folder "Art" and the 2 saved pages in it?');
      pfp.$('.pfp-confirm .pfp-dialog-buttons button').click();
      await waitFor(() => toast(pfp).startsWith('Removed'));
      assert.equal(toast(pfp),
          'Removed the folder "Art" and 2 saved pages.Undo');
    });

test('Shift+click ticks or unticks every row from the last one pressed, ' +
    'on view only, and starts afresh on a new filter', async () => {
  const pages = Array.from({length: 6}, (unused, i) => ({
    url: `/posts?tags=t${i}`, title: `Page ${i}`, sortOrder: (i + 1) * 1000,
  }));
  const pfp = await openList({pages});
  clickTick(pfp, 'Page 1');
  clickTick(pfp, 'Page 4', true);
  assert.deepEqual(ticked(pfp), ['Page 1', 'Page 2', 'Page 3', 'Page 4']);
  // Upwards, unticking: the range takes the pressed row's new state.
  clickTick(pfp, 'Page 2', true);
  assert.deepEqual(ticked(pfp), ['Page 1']);
  // Without Shift, a row of its own, and the next start.
  clickTick(pfp, 'Page 5');
  clickTick(pfp, 'Page 3', true);
  assert.deepEqual(ticked(pfp), ['Page 1', 'Page 3', 'Page 4', 'Page 5']);

  // A new filter: no start, so Shift+click ticks one row.
  pfp.$('.pfp-clear-selection').click();
  clickTick(pfp, 'Page 0');
  type(pfp, pfp.$('.pfp-filter'), 'page');
  await settle(5);
  clickTick(pfp, 'Page 3', true);
  assert.deepEqual(ticked(pfp), ['Page 0', 'Page 3'],
      'Page 0 stays ticked, as it stays on view; 1 and 2 are not ticked');
});

/**
 * A click on a part of a row, with keys held.
 * @return {!MouseEvent} The click, to read whether it was cancelled.
 */
function clickIn(pfp, target, keys = {}) {
  const init = {bubbles: true, cancelable: true, button: 0, ...keys};
  const down = new pfp.window.MouseEvent('mousedown', init);
  target.dispatchEvent(down);
  const click = new pfp.window.MouseEvent('click', init);
  target.dispatchEvent(click);
  return {down, click};
}

const addressOf = (pfp, label) => rowOf(pfp, label)
    .querySelector('.pfp-row-url');

test('Ctrl+click or ⌘+click on a row outside its links and buttons ' +
    'ticks or unticks it, folders too; a plain click does not',
async () => {
  const pfp = await openList(SAMPLE);
  const plainClick = clickIn(pfp, addressOf(pfp, 'Loose B'));
  assert.deepEqual(ticked(pfp), [], 'no key held: nothing');
  assert.equal(plainClick.down.defaultPrevented, false,
      'text can still be selected');

  const ctrl = clickIn(pfp, addressOf(pfp, 'Loose B'), {ctrlKey: true});
  assert.deepEqual(ticked(pfp), ['Loose B']);
  assert.equal(tickOf(pfp, 'Loose B').checked, true);
  assert.equal(ctrl.down.defaultPrevented, true,
      'no table cell is selected (Firefox)');
  clickIn(pfp, rowOf(pfp, 'Loose C').querySelector('.pfp-col-title'),
      {metaKey: true});
  clickIn(pfp, rowOf(pfp, '[Art]'), {ctrlKey: true});
  assert.deepEqual(ticked(pfp), ['[Art]', 'Loose B', 'Loose C']);
  assert.match(pfp.$('.pfp-select-all-line').textContent,
      /1 folder and 2 saved pages selected/);

  // Again: off.
  clickIn(pfp, addressOf(pfp, 'Loose B'), {ctrlKey: true});
  assert.deepEqual(ticked(pfp), ['[Art]', 'Loose C']);
  // Alt held as well: nothing.
  clickIn(pfp, addressOf(pfp, 'Loose A'), {ctrlKey: true, altKey: true});
  assert.deepEqual(ticked(pfp), ['[Art]', 'Loose C']);
});

test('Shift+click on a row ticks the rows from the last one pressed, ' +
    'a tick or a row, as Shift+click on a tick does', async () => {
  const pages = Array.from({length: 6}, (unused, i) => ({
    url: `/posts?tags=t${i}`, title: `Page ${i}`, sortOrder: (i + 1) * 1000,
  }));
  const pfp = await openList({pages});
  clickTick(pfp, 'Page 1');
  const shift = clickIn(pfp, addressOf(pfp, 'Page 4'), {shiftKey: true});
  assert.deepEqual(ticked(pfp), ['Page 1', 'Page 2', 'Page 3', 'Page 4']);
  assert.equal(shift.down.defaultPrevented, true, 'no text is selected');
  // Upwards from the row, unticking: the pressed row's new state.
  clickIn(pfp, addressOf(pfp, 'Page 2'), {shiftKey: true});
  assert.deepEqual(ticked(pfp), ['Page 1']);
  // A row pressed with Ctrl is the next start, for a tick's Shift+click.
  clickIn(pfp, addressOf(pfp, 'Page 5'), {ctrlKey: true});
  clickTick(pfp, 'Page 3', true);
  assert.deepEqual(ticked(pfp), ['Page 1', 'Page 3', 'Page 4', 'Page 5']);
  // With no start (a new filter), one row.
  pfp.$('.pfp-clear-selection').click();
  type(pfp, pfp.$('.pfp-filter'), 'page');
  await settle(5);
  clickIn(pfp, addressOf(pfp, 'Page 2'), {shiftKey: true});
  assert.deepEqual(ticked(pfp), ['Page 2']);
});

test('with Ctrl or Shift held, links and buttons in a row keep their own ' +
    'click: a title still opens in a new tab', async () => {
  const pfp = await openList(SAMPLE);
  const parts = [
    rowOf(pfp, 'Loose A').querySelector('.pfp-col-title > a'),
    rowOf(pfp, '[Art]').querySelector('.pfp-folder-link'),
    rowOf(pfp, 'Loose A').querySelector('.pfp-col-pin button'),
    rowOf(pfp, 'Loose A').querySelector('.pfp-select-mark'),
    rowOf(pfp, 'Loose A').querySelector('.pfp-handle'),
  ];
  assert.equal(parts.filter(Boolean).length, 5);
  for (const part of parts) {
    for (const keys of [{ctrlKey: true}, {metaKey: true}, {shiftKey: true}]) {
      const {down, click} = clickIn(pfp, part, keys);
      assert.equal(down.defaultPrevented, false, part.className);
      if (part.tagName === 'A') {
        assert.equal(click.defaultPrevented, false,
            'the browser opens the link');
      }
    }
  }
  assert.deepEqual(ticked(pfp), []);
  assert.ok(rowOf(pfp, '[Art]'),
      'the folder link left to the browser: the top is still shown');
});

test('Ctrl+click ticks a card in the cards view', async () => {
  const pfp = await openList(SAMPLE);
  pfp.$('.pfp-view-cards').click();
  await settle(2);
  clickIn(pfp, addressOf(pfp, 'Loose B'), {ctrlKey: true});
  clickIn(pfp, rowOf(pfp, '[Tag gardening]'), {ctrlKey: true});
  assert.deepEqual(ticked(pfp), ['Loose B', '[Tag gardening]']);
});

test('the list page is marked while Ctrl, ⌘ or Shift is held, not with ' +
    'Alt, so a row shows by its cursor that a click ticks it', async () => {
  const pfp = await openList(SAMPLE);
  const page = pfp.$('.pfp-page');
  const marked = () => page.classList.contains('pfp-tick-keys');
  const key = (type, init) => pfp.document.dispatchEvent(
      new pfp.window.KeyboardEvent(type, {bubbles: true, ...init}));
  assert.equal(marked(), false);
  key('keydown', {key: 'Control', ctrlKey: true});
  assert.equal(marked(), true, 'Ctrl');
  key('keydown', {key: 'Alt', ctrlKey: true, altKey: true});
  assert.equal(marked(), false, 'Ctrl+Alt ticks nothing');
  key('keyup', {key: 'Alt', ctrlKey: true});
  assert.equal(marked(), true);
  key('keyup', {key: 'Control'});
  assert.equal(marked(), false, 'let go');
  key('keydown', {key: 'Shift', shiftKey: true});
  assert.equal(marked(), true, 'Shift');
  pfp.window.dispatchEvent(new pfp.window.Event('blur'));
  assert.equal(marked(), false, 'the window left: no key is known held');
  // A key pressed in another window shows on the first move over the list.
  addressOf(pfp, 'Loose B').dispatchEvent(new pfp.window.MouseEvent(
      'mousemove', {bubbles: true, metaKey: true}));
  assert.equal(marked(), true, '⌘');
  addressOf(pfp, 'Loose B').dispatchEvent(new pfp.window.MouseEvent(
      'mousemove', {bubbles: true}));
  assert.equal(marked(), false);
});

test('a phone shows Move… and Remove, with Export selected… and Clear ' +
    'under ⋯', async () => {
  const pfp = await openList(SAMPLE, {phone: true});
  clickTick(pfp, 'Loose A');
  clickTick(pfp, 'Loose B');
  const more = pfp.$('.pfp-bulk-more');
  assert.ok(more.classList.contains('pfp-phone-only'));
  assert.ok(pfp.$('.pfp-export-selected').classList.contains('pfp-wide-only'));
  assert.equal(pfp.$('.pfp-move-selected .pfp-text-narrow').textContent,
      'Move…');
  more.click();
  assert.deepEqual(pfp.$$('.pfp-menu .pfp-menu-item')
      .map((item) => item.textContent), ['Export selected…', 'Clear']);
  pfp.$$('.pfp-menu .pfp-menu-item')
      .find((item) => item.textContent === 'Clear').click();
  assert.deepEqual(ticked(pfp), []);
  assert.equal(pfp.$('.pfp-menu'), null);
});

/**
 * Gives the rows boxes as a phone lays its cards out: row i at
 * 100 + 60i, 60 tall.
 * @param pfp
 */
function layOutCards(pfp) {
  const {HTMLElement, DOMRect} = pfp.window;
  // `pfp.shift` moves the table, as a line above it showing or going does.
  pfp.shift = 0;
  HTMLElement.prototype.getBoundingClientRect = function() {
    if (this.matches('tbody > tr.pfp-row')) {
      const i = [...this.parentNode.children].indexOf(this);
      return new DOMRect(0, 100 + pfp.shift + 60 * i, 360, 60);
    }
    if (this.matches('tbody')) return new DOMRect(0, 100 + pfp.shift, 360, 0);
    return new DOMRect(0, 0, 0, 0);
  };
  // The round mark under a point, as a browser finds it.
  pfp.document.elementFromPoint = (x, y) => rowsOf(pfp)
      .find((row, i) => y >= 100 + 60 * i && y < 160 + 60 * i)
      ?.querySelector('.pfp-select-box') ?? null;
}

const markOf = (pfp, label) =>
  rowOf(pfp, label).querySelector('.pfp-select-box');
/** The y of a card's middle. */
const cardY = (pfp, label) =>
  100 + 60 * rowsOf(pfp).indexOf(rowOf(pfp, label)) + 30;

/**
 * A finger lands on a card's round mark and slides to `to`'s middle, then
 * lifts; the browser's click on the mark it left follows.
 */
function slide(pfp, from, to, {pointerType = 'touch', lift = true} = {}) {
  pointer(pfp, 'pointerdown', markOf(pfp, from),
      {pointerType, clientX: 22, clientY: cardY(pfp, from)});
  for (const y of [cardY(pfp, from) + 4, cardY(pfp, from) + 15,
    cardY(pfp, to)]) {
    pointer(pfp, 'pointermove', pfp.document,
        {pointerType, clientX: 22, clientY: y});
  }
  if (!lift) return;
  pointer(pfp, 'pointerup', pfp.document,
      {pointerType, clientX: 22, clientY: cardY(pfp, to)});
  rowOf(pfp, to).querySelector('.pfp-select').click();
}

const SIX = {pages: Array.from({length: 6}, (unused, i) => ({
  url: `/posts?tags=t${i}`, title: `Page ${i}`, sortOrder: (i + 1) * 1000,
}))};

test('on a phone, with a page ticked, a slide along the marks ticks the ' +
    'rows it passes', async () => {
  const pfp = await openList(SIX, {phone: true});
  layOutCards(pfp);
  assert.equal(pfp.$('.pfp-list').classList.contains('pfp-selecting'), false);
  clickTick(pfp, 'Page 0');
  assert.ok(pfp.$('.pfp-list').classList.contains('pfp-selecting'),
      'the marks take a finger now (touch-action, styles.css)');
  slide(pfp, 'Page 2', 'Page 4');
  assert.deepEqual(ticked(pfp), ['Page 0', 'Page 2', 'Page 3', 'Page 4'],
      'the click on the mark the finger left changes nothing');
  assert.equal(pfp.$('.pfp-count-narrow').textContent, '4 / 6');

  // From a ticked row: they are unticked; going back, the rows no longer
  // covered are as they were.
  slide(pfp, 'Page 4', 'Page 1', {lift: false});
  assert.deepEqual(ticked(pfp), ['Page 0']);
  pointer(pfp, 'pointermove', pfp.document,
      {pointerType: 'touch', clientX: 22, clientY: cardY(pfp, 'Page 3')});
  assert.deepEqual(ticked(pfp), ['Page 0', 'Page 2']);
  pointer(pfp, 'pointerup', pfp.document,
      {pointerType: 'touch', clientX: 22, clientY: cardY(pfp, 'Page 3')});
  rowOf(pfp, 'Page 3').querySelector('.pfp-select').click();
  assert.deepEqual(ticked(pfp), ['Page 0', 'Page 2']);
  await settle(5);
  // Later clicks tick as ever.
  clickTick(pfp, 'Page 5');
  assert.deepEqual(ticked(pfp), ['Page 0', 'Page 2', 'Page 5']);
});

test('a tap on a mark ticks one row; with nothing ticked, or with a mouse, ' +
    'a slide does nothing', async () => {
  const pfp = await openList(SIX, {phone: true});
  layOutCards(pfp);
  slide(pfp, 'Page 1', 'Page 3', {lift: false});
  assert.deepEqual(ticked(pfp), [], 'nothing ticked: the page scrolls');
  pointer(pfp, 'pointerup', pfp.document, {pointerType: 'touch'});

  // A tap: the finger moves less than a slide's start.
  pointer(pfp, 'pointerdown', markOf(pfp, 'Page 1'),
      {pointerType: 'touch', clientX: 22, clientY: cardY(pfp, 'Page 1')});
  pointer(pfp, 'pointermove', pfp.document,
      {pointerType: 'touch', clientX: 22, clientY: cardY(pfp, 'Page 1') + 6});
  pointer(pfp, 'pointerup', pfp.document, {pointerType: 'touch'});
  rowOf(pfp, 'Page 1').querySelector('.pfp-select').click();
  assert.deepEqual(ticked(pfp), ['Page 1']);

  slide(pfp, 'Page 2', 'Page 4', {pointerType: 'mouse', lift: false});
  assert.deepEqual(ticked(pfp), ['Page 1'], 'a mouse has Shift+click');
  pointer(pfp, 'pointerup', pfp.document);
});

test('a slide follows the rows when the table moves under the finger',
    async () => {
      const pfp = await openList(SIX, {phone: true});
      layOutCards(pfp);
      clickTick(pfp, 'Page 0');
      pointer(pfp, 'pointerdown', markOf(pfp, 'Page 2'),
          {pointerType: 'touch', clientX: 22, clientY: cardY(pfp, 'Page 2')});
      pointer(pfp, 'pointermove', pfp.document,
          {pointerType: 'touch', clientX: 22, clientY: cardY(pfp, 'Page 2') + 15});
      // A line above the table goes (Select all N): the cards move up 34px.
      pfp.shift = -34;
      pointer(pfp, 'pointermove', pfp.document,
          {pointerType: 'touch', clientX: 22, clientY: 100 - 34 + 60 * 4 + 10});
      assert.deepEqual(ticked(pfp), ['Page 0', 'Page 2', 'Page 3', 'Page 4'],
          'the top of Page 4\'s card is Page 4');
      pointer(pfp, 'pointerup', pfp.document, {pointerType: 'touch'});
    });

test('the list read again during a slide is drawn once the finger lifts',
    async () => {
      const pfp = await openList(SIX, {phone: true});
      layOutCards(pfp);
      clickTick(pfp, 'Page 0');
      slide(pfp, 'Page 1', 'Page 2', {lift: false});
      const row = rowOf(pfp, 'Page 1');
      await pfp.probe('savePage')(1, {url: `${SITE}/posts?tags=new`,
        title: 'Saved meanwhile'});
      pfp.probe('notifyPagesChanged')();
      await settle(5);
      assert.equal(rowOf(pfp, 'Page 1'), row, 'the rows stay under the finger');
      assert.ok(!labels(pfp).includes('Saved meanwhile'));
      pointer(pfp, 'pointerup', pfp.document, {pointerType: 'touch',
        clientX: 22, clientY: cardY(pfp, 'Page 2')});
      await waitFor(() => labels(pfp).includes('Saved meanwhile'));
      assert.deepEqual(ticked(pfp), ['Page 0', 'Page 1', 'Page 2']);
    });

test('a PC has no slide', async () => {
  const pfp = await openList(SIX);
  layOutCards(pfp);
  clickTick(pfp, 'Page 0');
  slide(pfp, 'Page 2', 'Page 4', {lift: false});
  assert.deepEqual(ticked(pfp), ['Page 0']);
  pointer(pfp, 'pointerup', pfp.document, {pointerType: 'touch'});
});
