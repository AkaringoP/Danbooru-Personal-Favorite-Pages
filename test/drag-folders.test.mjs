/**
 * Dropping pages on folders while dragging them (feature F, F.5d; F-11,
 * F-17, F-20): the folders' rows, the strip of folders, the path's top,
 * several pages at once, and this browser's recent folders. jsdom lays
 * nothing out, so the rows, the strip's chips and the path's top are
 * given boxes here, as a browser would lay them out; the real drag is
 * checked in headless Chrome.
 */
import {test, after} from 'node:test';
import assert from 'node:assert/strict';
import {
  BASE_TIME, LIST_URL, NOT_FOUND, SITE, danbooruBody, loadScript, pageReady,
  plain, pointer, seededDatabase, settle, storedRecords, waitFor,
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

/** Row i stands at 100 + 40i, 40 tall, 800 wide; the strip at the top. */
const ROW_TOP = 100;
const ROW_HEIGHT = 40;

/**
 * Gives the rows, their body, the strip's chips and the path's top boxes,
 * as a browser lays them out (rows by their place in the table, chips side
 * by side).
 * @param pfp
 */
function layOut(pfp) {
  const {HTMLElement, DOMRect} = pfp.window;
  HTMLElement.prototype.getBoundingClientRect = function() {
    if (this.matches('tbody > tr.pfp-row')) {
      const i = [...this.parentNode.children].indexOf(this);
      return new DOMRect(0, ROW_TOP + ROW_HEIGHT * i, 800, ROW_HEIGHT);
    }
    if (this.matches('tbody')) {
      const rows = this.querySelectorAll(':scope > tr.pfp-row').length;
      return new DOMRect(0, ROW_TOP, 800, ROW_HEIGHT * rows);
    }
    if (this.matches('.pfp-drop-strip')) return new DOMRect(0, 8, 900, 44);
    if (this.matches('.pfp-drop-chip')) {
      const i = [...this.parentNode.querySelectorAll('.pfp-drop-chip')]
          .indexOf(this);
      return new DOMRect(10 + 110 * i, 12, 100, 36);
    }
    if (this.matches('.pfp-path-top')) return new DOMRect(20, 60, 150, 30);
    return new DOMRect(0, 0, 0, 0);
  };
}

async function openList({pages = [], folders = [], recent}, options = {}) {
  const indexedDB = await seededDatabase(pages);
  await seedFolders(indexedDB, folders);
  if (recent) {
    const seeder = loadScript({url: `${SITE}/static/blank`, indexedDB});
    for (const id of [...recent].reverse()) {
      await seeder.probe('noteRecentFolder')(1, id);
    }
    seeder.close();
  }
  const pfp = loadScript({
    url: LIST_URL,
    title: 'Page not found | Danbooru',
    body: danbooruBody(NOT_FOUND),
    // The page's own checks never answer, so no page reads as stale.
    fetch: () => new Promise(() => {}),
    reducedMotion: true,
    ...options,
    indexedDB,
  });
  opened.push(pfp);
  await pageReady(pfp);
  await waitFor(() => pfp.$('.pfp-list > *'));
  layOut(pfp);
  return pfp;
}

const SAMPLE = {
  folders: [
    {id: 'f-art', name: 'Art', sortOrder: 1500},
    {id: 'f-tags', name: 'Tag gardening', sortOrder: 3500},
  ],
  pages: [
    {url: '/posts?tags=a', title: 'Loose A', sortOrder: 1000},
    {url: '/posts?tags=b', title: 'Loose B', sortOrder: 2000},
    {url: '/posts?tags=c', title: 'Loose C', sortOrder: 3000},
    {url: '/artists/1', title: 'Artist one', folderId: 'f-art',
      sortOrder: 100},
    {url: '/wiki_pages/howto:tag', title: 'Tag wiki', folderId: 'f-tags',
      sortOrder: 50},
  ],
};
// The top of the list: Loose A, [Art], Loose B, Loose C, [Tag gardening].

const rowsOf = (pfp) => pfp.$$('.pfp-row');
const labelOf = (row) => row.classList.contains('pfp-folder-row') ?
  `[${row.querySelector('.pfp-folder-link').textContent}]` :
  row.querySelector('.pfp-col-title > a').textContent;
const labels = (pfp) => rowsOf(pfp).map(labelOf);
const rowOf = (pfp, label) => rowsOf(pfp).find((row) =>
  labelOf(row) === label);
const handleOf = (pfp, label) =>
  rowOf(pfp, label).querySelector('.pfp-handle');
/** The y of a row's place: its top, plus `at` of its height. */
const yOf = (pfp, label, at = 0.5) =>
  ROW_TOP + ROW_HEIGHT * (rowsOf(pfp).indexOf(rowOf(pfp, label)) + at);
const toast = (pfp) => pfp.$('#pfp-toast')?.textContent ?? '';
const strip = (pfp) => pfp.$('.pfp-drop-strip');
const chips = (pfp) => [...(strip(pfp)?.querySelectorAll('.pfp-drop-chip') ??
  [])].map((chip) => chip.textContent);
const chipOf = (pfp, text) =>
  [...strip(pfp).querySelectorAll('.pfp-drop-chip')]
      .find((chip) => chip.querySelector('.pfp-drop-name').textContent ===
        text);
const pill = (pfp) => pfp.$('.pfp-drag-pill');
const marked = (pfp, className) =>
  pfp.$$(`.${className}`).map((element) =>
    element.matches('.pfp-row') ? labelOf(element) : element.textContent);

/** Presses a row's ≡ and moves the mouse to (x, y). */
function lift(pfp, label, y = yOf(pfp, label)) {
  pointer(pfp, 'pointerdown', handleOf(pfp, label),
      {clientX: 780, clientY: yOf(pfp, label)});
  pointer(pfp, 'pointermove', pfp.document, {clientX: 400, clientY: y});
}

function moveTo(pfp, clientX, clientY) {
  pointer(pfp, 'pointermove', pfp.document, {clientX, clientY});
}

function drop(pfp, clientX, clientY) {
  pointer(pfp, 'pointerup', pfp.document, {clientX, clientY});
}

/** Moves the pointer onto a chip of the strip. */
function onChip(pfp, text) {
  const chip = chipOf(pfp, text);
  const {left, top} = chip.getBoundingClientRect();
  return [left + 50, top + 18];
}

async function folderOfTitle(pfp, title) {
  const record = (await storedRecords(pfp)).find((each) =>
    each.title === title);
  return record.folderId ?? null;
}

test('zoneOf: the middle half of a row is into it, the quarters between',
    async () => {
      const pfp = await openList(SAMPLE);
      const zoneOf = pfp.probe('zoneOf');
      assert.deepEqual([0, 9, 10, 20, 30, 31, 40].map((y) =>
        zoneOf(0, 40, y)),
      ['before', 'before', 'into', 'into', 'into', 'after', 'after']);
    });

test('stripFolders: recent ones first, then the list\'s order, never the ' +
    'folder on view', async () => {
  const pfp = await openList(SAMPLE);
  const stripFolders = pfp.probe('stripFolders');
  const live = ['a', 'b', 'c', 'd', 'e'].map((id) => ({id, name: id}));
  const names = (result) => ({
    chips: plain(result.chips).map((folder) => folder.id),
    others: result.others,
  });
  assert.deepEqual(names(stripFolders(live, [], null, 3)),
      {chips: ['a', 'b', 'c'], others: 2});
  assert.deepEqual(names(stripFolders(live, ['d', 'gone', 'b', 'd'], null,
      8)), {chips: ['d', 'b', 'a', 'c', 'e'], others: 0});
  assert.deepEqual(names(stripFolders(live, ['c', 'a'], 'c', 2)),
      {chips: ['a', 'b'], others: 2});
});

test('recent folders: newest first, once each, ten at most, per account',
    async () => {
      const pfp = await openList(SAMPLE);
      const note = pfp.probe('noteRecentFolder');
      const read = pfp.probe('readRecentFolders');
      for (let i = 0; i < 12; i++) await note(1, `f${i}`);
      await note(1, 'f5');
      assert.deepEqual(plain(await read(1)),
          ['f5', 'f11', 'f10', 'f9', 'f8', 'f7', 'f6', 'f4', 'f3', 'f2']);
      assert.deepEqual(plain(await read(2)), [], 'another account has none');
    });

test('with no folder a drag only moves rows, as before', async () => {
  const pfp = await openList({pages: SAMPLE.pages.slice(0, 3)});
  lift(pfp, 'Loose A', yOf(pfp, 'Loose B', 0.9));
  assert.equal(strip(pfp), null);
  assert.equal(pill(pfp), null);
  assert.equal(pfp.$('.pfp-live').textContent, '');
  drop(pfp, 400, yOf(pfp, 'Loose B', 0.9));
  await waitFor(() => labels(pfp)[0] === 'Loose B');
  assert.deepEqual(labels(pfp), ['Loose B', 'Loose A', 'Loose C']);
});

test('a lifted page rings the folders and shows the strip; a lifted ' +
    'folder shows neither', async () => {
  const pfp = await openList(SAMPLE);
  lift(pfp, 'Loose B');
  assert.deepEqual(marked(pfp, 'pfp-drop-candidate'),
      ['[Art]', '[Tag gardening]']);
  assert.deepEqual(chips(pfp), ['Art', 'Tag gardening', 'Other folder…']);
  assert.equal(strip(pfp).querySelector('.pfp-drop-label').textContent,
      'Folders', 'no recent folder yet: the list\'s order');
  assert.equal(strip(pfp).getAttribute('aria-hidden'), 'true');
  assert.equal(pill(pfp).hidden, true, 'between rows the row itself moves');
  assert.equal(pfp.$('.pfp-live').textContent, 'Moving "Loose B".');
  pointer(pfp, 'pointerup', pfp.document, {clientX: 400,
    clientY: yOf(pfp, 'Loose B')});
  await waitFor(() => !pfp.$('.pfp-row-dragging'));
  assert.equal(strip(pfp), null);
  assert.deepEqual(marked(pfp, 'pfp-drop-candidate'), []);

  lift(pfp, '[Art]');
  assert.equal(strip(pfp), null, 'a folder never goes into another (F-3)');
  assert.deepEqual(marked(pfp, 'pfp-drop-candidate'), []);
  drop(pfp, 400, yOf(pfp, '[Art]'));
  await waitFor(() => !pfp.$('.pfp-row-dragging'));
});

test('the strip offers eight folders at most; Other folder… counts the rest',
    async () => {
      const folders = Array.from({length: 10}, (unused, i) => ({
        id: `f${i}`, name: `Folder ${i}`, sortOrder: (i + 1) * 100,
      }));
      const pfp = await openList({folders, pages: [{url: '/posts?tags=a',
        title: 'Loose A', sortOrder: 5000}], recent: ['f7']});
      lift(pfp, 'Loose A');
      assert.deepEqual(chips(pfp), ['Folder 7', 'Folder 0', 'Folder 1',
        'Folder 2', 'Folder 3', 'Folder 4', 'Folder 5', 'Folder 6',
        'Other folder…2']);
      drop(pfp, 400, yOf(pfp, 'Loose A'));
      await waitFor(() => !pfp.$('.pfp-row-dragging'));
    });

test('dropped on a folder\'s row\'s middle, a page goes into it, with Undo',
    async () => {
      const pfp = await openList(SAMPLE);
      const y = yOf(pfp, '[Tag gardening]');
      lift(pfp, 'Loose A', y);
      const target = rowOf(pfp, '[Tag gardening]');
      assert.ok(target.classList.contains('pfp-drop-target'));
      assert.ok(target.querySelector('.pfp-icon-folder-open'),
          'its folder opens');
      assert.equal(target.querySelector('.pfp-drop-hint').textContent,
          'Move into this folder');
      assert.ok(rowOf(pfp, 'Loose A').classList
          .contains('pfp-row-placeholder'), 'the page waits in its gap');
      assert.equal(pill(pfp).hidden, false);
      assert.equal(pill(pfp).textContent,
          'Loose AMove into Tag gardening');
      assert.equal(pfp.$('.pfp-live').textContent,
          'Move into Tag gardening');
      drop(pfp, 400, y);
      await waitFor(() => toast(pfp) === 'Moved to "Tag gardening".Undo');
      await waitFor(() => labels(pfp).length === 4);
      assert.deepEqual(labels(pfp),
          ['[Art]', 'Loose B', 'Loose C', '[Tag gardening]']);
      assert.equal(await folderOfTitle(pfp, 'Loose A'), 'f-tags');
      assert.equal(pill(pfp), null);
      assert.equal(strip(pfp), null);
      assert.deepEqual(plain(await pfp.probe('readRecentFolders')(1)),
          ['f-tags']);

      pfp.$('#pfp-toast button').click();
      await waitFor(() => toast(pfp) === 'Moved back.');
      await waitFor(() => labels(pfp).length === 5);
      assert.deepEqual(labels(pfp), ['Loose A', '[Art]', 'Loose B',
        'Loose C', '[Tag gardening]']);
    });

test('dropped on a folder\'s row\'s edge, a page moves in the list',
    async () => {
      const pfp = await openList(SAMPLE);
      // The top quarter of [Tag gardening], on its way down: between rows.
      lift(pfp, 'Loose C', yOf(pfp, '[Tag gardening]', 0.9));
      assert.deepEqual(marked(pfp, 'pfp-drop-target'), []);
      drop(pfp, 400, yOf(pfp, '[Tag gardening]', 0.9));
      await waitFor(() => labels(pfp)[4] === 'Loose C');
      assert.deepEqual(labels(pfp), ['Loose A', '[Art]', 'Loose B',
        '[Tag gardening]', 'Loose C']);
      assert.equal(await folderOfTitle(pfp, 'Loose C'), null);
    });

test('over a folder and off it again, the page moves in the list as ever',
    async () => {
      const pfp = await openList(SAMPLE);
      lift(pfp, 'Loose B', yOf(pfp, '[Art]'));
      assert.deepEqual(marked(pfp, 'pfp-drop-target'), ['[Art]']);
      moveTo(pfp, 400, yOf(pfp, 'Loose A', 0.3));
      assert.deepEqual(marked(pfp, 'pfp-drop-target'), []);
      assert.equal(rowOf(pfp, '[Art]').querySelector('.pfp-drop-hint'), null);
      assert.equal(rowOf(pfp, 'Loose B').classList
          .contains('pfp-row-placeholder'), false);
      assert.equal(pill(pfp).hidden, true);
      drop(pfp, 400, yOf(pfp, 'Loose A', 0.3));
      await waitFor(() => labels(pfp)[0] === 'Loose B');
      assert.equal(await folderOfTitle(pfp, 'Loose B'), null);
    });

test('a chip of the strip takes the page into its folder, recent ones ' +
    'first', async () => {
  const pfp = await openList({...SAMPLE, recent: ['f-tags']});
  lift(pfp, 'Loose B');
  assert.deepEqual(chips(pfp), ['Tag gardening', 'Art', 'Other folder…']);
  assert.equal(strip(pfp).querySelector('.pfp-drop-label').textContent,
      'Recent folders');
  const [x, y] = onChip(pfp, 'Art');
  moveTo(pfp, x, y);
  assert.ok(chipOf(pfp, 'Art').classList.contains('pfp-drop-target'));
  assert.equal(pill(pfp).textContent, 'Loose BMove into Art');
  drop(pfp, x, y);
  await waitFor(() => toast(pfp) === 'Moved to "Art".Undo');
  assert.equal(await folderOfTitle(pfp, 'Loose B'), 'f-art');
  assert.deepEqual(plain(await pfp.probe('readRecentFolders')(1)),
      ['f-art', 'f-tags']);
});

test('in a folder the strip starts with Unfiled, and the path\'s top takes ' +
    'pages out too', async () => {
  const pages = [...SAMPLE.pages,
    {url: '/artists/2', title: 'Artist two', folderId: 'f-art',
      sortOrder: 200}];
  const pfp = await openList({...SAMPLE, pages},
      {url: `${LIST_URL}?folder=f-art`});
  assert.deepEqual(labels(pfp), ['Artist one', 'Artist two']);
  lift(pfp, 'Artist one');
  assert.deepEqual(chips(pfp), ['Unfiled', 'Tag gardening', 'Other folder…'],
      'not the folder on view');
  assert.deepEqual(marked(pfp, 'pfp-drop-candidate'), ['Favorite Pages']);
  moveTo(pfp, 60, 75);
  assert.deepEqual(marked(pfp, 'pfp-drop-target'), ['Favorite Pages']);
  assert.equal(pill(pfp).textContent, 'Artist oneMove out to Unfiled');
  drop(pfp, 60, 75);
  await waitFor(() => toast(pfp) === 'Moved out of its folder.Undo');
  await waitFor(() => labels(pfp).length === 1);
  assert.equal(await folderOfTitle(pfp, 'Artist one'), null);

  lift(pfp, 'Artist two');
  const [x, y] = onChip(pfp, 'Unfiled');
  moveTo(pfp, x, y);
  assert.equal(pill(pfp).textContent, 'Artist twoMove out to Unfiled');
  assert.equal(chipOf(pfp, 'Unfiled').querySelector('.pfp-icon-folder-open'),
      null, 'Unfiled is no folder to open');
  drop(pfp, x, y);
  await waitFor(() => labels(pfp).length === 0);
  assert.equal(await folderOfTitle(pfp, 'Artist two'), null);
  assert.deepEqual(plain(await pfp.probe('readRecentFolders')(1)), [],
      'no folder was used');
});

test('Other folder… asks where once the rows are home', async () => {
  const pfp = await openList(SAMPLE);
  lift(pfp, 'Loose C');
  assert.equal(chipOf(pfp, 'Other folder…')
      .querySelector('.pfp-drop-count').hidden, true, 'none left over');
  const [x, y] = onChip(pfp, 'Other folder…');
  moveTo(pfp, x, y);
  assert.equal(pill(pfp).textContent, 'Loose CPick a folder…');
  drop(pfp, x, y);
  await waitFor(() => pfp.$('.pfp-folder-picks'));
  assert.equal(pfp.$('.pfp-move-what').textContent, 'Loose C');
  assert.deepEqual(labels(pfp), ['Loose A', '[Art]', 'Loose B', 'Loose C',
    '[Tag gardening]'], 'nothing moved yet');
  [...pfp.$$('.pfp-folder-picks label')].find((label) =>
    label.textContent === 'Art').querySelector('input').click();
  pfp.$('.pfp-dialog .button-primary').click();
  await waitFor(() => toast(pfp) === 'Moved to "Art".Undo');
  assert.equal(await folderOfTitle(pfp, 'Loose C'), 'f-art');
  assert.deepEqual(plain(await pfp.probe('readRecentFolders')(1)),
      ['f-art'], 'the picker notes the folder too');
});

test('Esc puts the page back and takes the strip and the marks away',
    async () => {
      const pfp = await openList(SAMPLE);
      lift(pfp, 'Loose A', yOf(pfp, '[Art]'));
      assert.deepEqual(marked(pfp, 'pfp-drop-target'), ['[Art]']);
      pfp.document.dispatchEvent(new pfp.window.KeyboardEvent('keydown',
          {key: 'Escape', bubbles: true}));
      await waitFor(() => !pfp.$('.pfp-row-dragging'));
      assert.equal(strip(pfp), null);
      assert.equal(pill(pfp), null);
      assert.deepEqual(marked(pfp, 'pfp-drop-candidate'), []);
      assert.deepEqual(marked(pfp, 'pfp-drop-target'), []);
      assert.equal(pfp.$('.pfp-drop-hint'), null);
      assert.equal(pfp.$('.pfp-live').textContent, 'Not moved.');
      drop(pfp, 400, yOf(pfp, '[Art]'));
      await settle(5);
      assert.equal(await folderOfTitle(pfp, 'Loose A'), null);
    });

test('a ticked page\'s ≡ carries every ticked page, into folders only',
    async () => {
      const pfp = await openList(SAMPLE);
      rowOf(pfp, 'Loose A').querySelector('.pfp-select').click();
      rowOf(pfp, 'Loose C').querySelector('.pfp-select').click();
      lift(pfp, 'Loose C', yOf(pfp, 'Loose B'));
      assert.equal(pill(pfp).hidden, false, 'the pill from the start');
      assert.ok(pill(pfp).classList.contains('pfp-drag-stack'));
      assert.equal(pill(pfp).querySelector('.pfp-pill-count').textContent,
          '2');
      assert.equal(pill(pfp).querySelector('.pfp-pill-where').textContent,
          'Drop on a folder');
      assert.deepEqual(marked(pfp, 'pfp-row-carried'), ['Loose A']);
      assert.equal(pfp.$('.pfp-live').textContent,
          'Moving 2 saved pages. Drop them on a folder.');
      // Between rows: nothing moves (F-17).
      drop(pfp, 400, yOf(pfp, 'Loose B'));
      await waitFor(() => !pfp.$('.pfp-row-dragging'));
      await settle(5);
      assert.deepEqual(labels(pfp), ['Loose A', '[Art]', 'Loose B',
        'Loose C', '[Tag gardening]']);
      assert.deepEqual(marked(pfp, 'pfp-row-carried'), []);
      assert.equal(pfp.$$('.pfp-row-selected').length, 2, 'still ticked');

      // A folder's whole row takes several.
      lift(pfp, 'Loose A', yOf(pfp, '[Tag gardening]', 0.1));
      assert.deepEqual(marked(pfp, 'pfp-drop-target'), ['[Tag gardening]']);
      drop(pfp, 400, yOf(pfp, '[Tag gardening]', 0.1));
      await waitFor(() => toast(pfp) ===
        'Moved 2 saved pages to "Tag gardening".Undo');
      await waitFor(() => labels(pfp).length === 3);
      assert.deepEqual(labels(pfp), ['[Art]', 'Loose B', '[Tag gardening]']);
      assert.equal(pfp.$$('.pfp-row-selected').length, 0, 'unticked');
      assert.equal(pfp.$('.pfp-bulk-actions').hidden, true);
      rowOf(pfp, '[Tag gardening]').querySelector('.pfp-folder-link')
          .click();
      await waitFor(() => labels(pfp).length === 3);
      assert.deepEqual(labels(pfp), ['Loose A', 'Loose C', 'Tag wiki'],
          'in the order they stood');
    });

test('an unticked page\'s ≡ carries that page alone', async () => {
  const pfp = await openList(SAMPLE);
  rowOf(pfp, 'Loose A').querySelector('.pfp-select').click();
  rowOf(pfp, 'Loose C').querySelector('.pfp-select').click();
  lift(pfp, 'Loose B', yOf(pfp, '[Art]'));
  assert.equal(pill(pfp).querySelector('.pfp-pill-count'), null);
  assert.deepEqual(marked(pfp, 'pfp-row-carried'), []);
  drop(pfp, 400, yOf(pfp, '[Art]'));
  await waitFor(() => toast(pfp) === 'Moved to "Art".Undo');
  assert.equal(await folderOfTitle(pfp, 'Loose B'), 'f-art');
  assert.equal(await folderOfTitle(pfp, 'Loose A'), null);
  await waitFor(() => labels(pfp).length === 4);
  assert.equal(pfp.$$('.pfp-row-selected').length, 2, 'the ticks stay');
});

test('"Select all N" takes the folders too, so a drag carries the page ' +
    'lifted only (user request, 2026-12-05)', async () => {
  const pages = Array.from({length: 23}, (unused, i) => ({
    url: `/posts?tags=t${i}`, title: `Page ${String(i).padStart(2, '0')}`,
    sortOrder: (i + 2) * 1000,
  }));
  const pfp = await openList({folders: [{id: 'f-art', name: 'Art',
    sortOrder: 1000}], pages});
  pfp.$('.pfp-select-all').click();
  assert.equal(pfp.$('.pfp-count-wide').textContent,
      '1 folder and 19 saved pages selected');
  pfp.$('.pfp-select-banner .pfp-link-button').click();
  assert.equal(pfp.$('.pfp-count-wide').textContent,
      'All 1 folder and 23 saved pages selected');
  lift(pfp, 'Page 03', yOf(pfp, '[Art]'));
  assert.equal(pill(pfp).querySelector('.pfp-pill-count'), null);
  drop(pfp, 400, yOf(pfp, '[Art]'));
  await waitFor(() => toast(pfp) === 'Moved to "Art".Undo');
  const records = await storedRecords(pfp);
  assert.deepEqual(records.filter((record) => record.folderId === 'f-art')
      .map((record) => record.title), ['Page 03']);
});

test('with a folder ticked among pages, a drag carries the page lifted ' +
    'only', async () => {
  const pfp = await openList(SAMPLE);
  for (const label of ['Loose A', 'Loose B', '[Tag gardening]']) {
    rowOf(pfp, label).querySelector('.pfp-select').click();
  }
  lift(pfp, 'Loose B', yOf(pfp, '[Art]'));
  assert.equal(pill(pfp).querySelector('.pfp-pill-count'), null);
  drop(pfp, 400, yOf(pfp, '[Art]'));
  await waitFor(() => toast(pfp) === 'Moved to "Art".Undo');
  assert.equal(await folderOfTitle(pfp, 'Loose B'), 'f-art');
  assert.equal(await folderOfTitle(pfp, 'Loose A'), null);
});

test('a drop that fails brings the rows back', async () => {
  const pfp = await openList(SAMPLE);
  lift(pfp, 'Loose B', yOf(pfp, '[Art]'));
  // The folder goes meanwhile (another tab, a sync).
  await pfp.probe('removeFolder')(1, 'f-art');
  drop(pfp, 400, yOf(pfp, '[Art]'));
  await waitFor(() => toast(pfp) === 'This folder was removed meanwhile.');
  await waitFor(() => !pfp.$('.pfp-row-gone') &&
    labels(pfp).includes('Loose B'));
  assert.equal(await folderOfTitle(pfp, 'Loose B'), null);
});

test('on the strip only its chips take a drop: a folder\'s row scrolled ' +
    'under it is out of sight', async () => {
  const pfp = await openList(SAMPLE);
  lift(pfp, 'Loose C');
  moveTo(pfp, 400, yOf(pfp, '[Art]'));
  assert.deepEqual(marked(pfp, 'pfp-drop-target'), ['[Art]']);
  // The page scrolls up 110px: [Art] (at 140) stands at 30, under the
  // strip (8 to 52).
  Object.defineProperty(pfp.window, 'scrollY',
      {value: 110, configurable: true});
  moveTo(pfp, 850, 45);
  assert.deepEqual(marked(pfp, 'pfp-drop-target'), [],
      'the strip\'s empty end over [Art]\'s middle');
  // Out of the list: the pill, which says a drop there moves nothing.
  assert.equal(pill(pfp).hidden, false);
  assert.match(pill(pfp).textContent, /Drop on a folder/);
  assert.equal(pfp.$('.pfp-live').textContent,
      'Out of the list: drop on a folder, or nothing moves.');
  drop(pfp, 850, 45);
  await settle(5);
  assert.equal(await folderOfTitle(pfp, 'Loose C'), null);
  assert.doesNotMatch(toast(pfp), /Moved/);
  assert.deepEqual(labels(pfp),
      ['Loose A', '[Art]', 'Loose B', 'Loose C', '[Tag gardening]'],
      'and it stays in its place');
});

test('a page lifted out of the list, above or below its rows, waits at ' +
    'home under the pill, and dropped there moves nothing (user request, ' +
    '2026-12-05)', async () => {
  const pfp = await openList(SAMPLE);
  const row = rowOf(pfp, 'Loose B');
  lift(pfp, 'Loose B');
  // Up past Loose A, still in the list: the row follows as ever.
  moveTo(pfp, 400, ROW_TOP + 5);
  assert.equal(pill(pfp).hidden, true);
  assert.equal(row.classList.contains('pfp-row-placeholder'), false);
  // Above the rows, under the strip: the row goes home, the pill follows.
  moveTo(pfp, 400, ROW_TOP - 20);
  assert.equal(pill(pfp).hidden, false);
  assert.match(pill(pfp).textContent, /Drop on a folder/);
  assert.equal(row.classList.contains('pfp-row-placeholder'), true);
  assert.equal(pfp.$('.pfp-live').textContent,
      'Out of the list: drop on a folder, or nothing moves.');
  // Back in, then below the last row.
  moveTo(pfp, 400, ROW_TOP + 5);
  assert.equal(pill(pfp).hidden, true);
  assert.equal(row.classList.contains('pfp-row-placeholder'), false);
  assert.equal(pfp.$('.pfp-live').textContent, 'Back in the list.');
  moveTo(pfp, 400, ROW_TOP + ROW_HEIGHT * 5 + 30);
  assert.equal(pill(pfp).hidden, false);
  drop(pfp, 400, ROW_TOP + ROW_HEIGHT * 5 + 30);
  await settle(5);
  assert.equal(pfp.$('.pfp-live').textContent, 'Not moved.');
  assert.doesNotMatch(toast(pfp), /Moved/);
  assert.deepEqual(labels(pfp),
      ['Loose A', '[Art]', 'Loose B', 'Loose C', '[Tag gardening]']);
  // With no folder there is nowhere to drop: the row moves as ever.
  const plain = await openList({pages: SAMPLE.pages.filter((p) =>
    !p.folderId)});
  lift(plain, 'Loose B');
  moveTo(plain, 400, ROW_TOP - 20);
  drop(plain, 400, ROW_TOP - 20);
  await waitFor(() => labels(plain)[0] === 'Loose B');
});

test('the list read again during a drag is drawn once the drag ends',
    async () => {
      const pfp = await openList(SAMPLE);
      lift(pfp, 'Loose B', yOf(pfp, 'Loose B') + 5);
      await pfp.probe('savePage')(1,
          {url: `${SITE}/posts?tags=new`, title: 'Saved meanwhile'});
      pfp.probe('notifyPagesChanged')();
      await settle(5);
      assert.ok(!labels(pfp).includes('Saved meanwhile'),
          'not under the pointer');
      pfp.document.dispatchEvent(new pfp.window.KeyboardEvent('keydown',
          {key: 'Escape', bubbles: true}));
      await waitFor(() => labels(pfp).includes('Saved meanwhile'));
    });
