/**
 * Feature G (G.2): dragging cards on the grid. jsdom lays nothing out, so
 * the cards are given boxes here, three to a line as a browser lays them
 * out; the real drag is checked in headless Chrome.
 */
import {test, after} from 'node:test';
import assert from 'node:assert/strict';
import {
  BASE_TIME, LIST_URL, NOT_FOUND, SITE, danbooruBody, loadScript, pageReady,
  pointer, seededDatabase, settle, storedRecords, waitFor,
} from './harness.mjs';

const opened = [];
after(async () => {
  await settle(20);
  for (const pfp of opened) pfp.close();
});

/** Card i: three to a line, 290 by 190, 10 apart. */
const COLUMNS = 3;
const LEFT = 10;
const TOP = 100;
const WIDTH = 290;
const HEIGHT = 190;
const STEP_X = 300;
const STEP_Y = 200;

const boxOf = (i) => ({
  left: LEFT + STEP_X * (i % COLUMNS),
  top: TOP + STEP_Y * Math.floor(i / COLUMNS),
});

function layOut(pfp) {
  const {HTMLElement, DOMRect} = pfp.window;
  HTMLElement.prototype.getBoundingClientRect = function() {
    if (this.matches('tbody > tr.pfp-row')) {
      const {left, top} = boxOf([...this.parentNode.children].indexOf(this));
      return new DOMRect(left, top, WIDTH, HEIGHT);
    }
    if (this.matches('tbody')) {
      const rows = this.querySelectorAll(':scope > tr.pfp-row').length;
      const lines = Math.ceil(rows / COLUMNS);
      return new DOMRect(LEFT, TOP, STEP_X * COLUMNS, STEP_Y * lines);
    }
    if (this.matches('.pfp-drop-strip')) return new DOMRect(0, 8, 900, 44);
    return new DOMRect(0, 0, 0, 0);
  };
}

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

async function openCards({pages, folders = []}) {
  const indexedDB = await seededDatabase(pages);
  await seedFolders(indexedDB, folders);
  const pfp = loadScript({
    url: LIST_URL,
    title: 'Page not found | Danbooru',
    body: danbooruBody(NOT_FOUND),
    fetch: () => new Promise(() => {}),
    reducedMotion: true,
    indexedDB,
  });
  opened.push(pfp);
  await pageReady(pfp);
  await waitFor(() => pfp.$('.pfp-list tbody tr.pfp-row'));
  pfp.$('.pfp-view-cards').click();
  layOut(pfp);
  return pfp;
}

const rowsOf = (pfp) => pfp.$$('tbody tr.pfp-row');
const labelOf = (row) => row.classList.contains('pfp-folder-row') ?
  `[${row.querySelector('.pfp-folder-link').textContent}]` :
  row.querySelector('.pfp-col-title > a').textContent;
const labels = (pfp) => rowsOf(pfp).map(labelOf);
const indexOf = (pfp, label) => labels(pfp).indexOf(label);

/**
 * Presses a card's ≡, at the card's bottom right corner as the CSS puts
 * it, and moves the pointer so the card's centre is over (x, y).
 */
function lift(pfp, label, x, y) {
  const {left, top} = boxOf(indexOf(pfp, label));
  const grip = {x: left + WIDTH - 15, y: top + HEIGHT - 15};
  const handle = rowsOf(pfp)[indexOf(pfp, label)].querySelector('.pfp-handle');
  pointer(pfp, 'pointerdown', handle, {clientX: grip.x, clientY: grip.y});
  const centre = {x: left + WIDTH / 2, y: top + HEIGHT / 2};
  const at = {x: grip.x + x - centre.x, y: grip.y + y - centre.y};
  pointer(pfp, 'pointermove', pfp.document, {clientX: at.x, clientY: at.y});
  return at;
}

function drop(pfp, {x, y}) {
  pointer(pfp, 'pointerup', pfp.document, {clientX: x, clientY: y});
}

/** The middle of card i's place. */
const middleOf = (i) => ({
  x: boxOf(i).left + WIDTH / 2,
  y: boxOf(i).top + HEIGHT / 2,
});

const PAGES = ['A', 'B', 'C', 'D', 'E'].map((title, i) => ({
  url: `/posts?tags=${title.toLowerCase()}`,
  title,
  sortOrder: 1000 * (i + 1),
}));

test('a card follows the pointer both ways; the cards between take the ' +
    'places next to theirs, across a line\'s end', async () => {
  const pfp = await openCards({pages: PAGES});
  assert.deepEqual(labels(pfp), ['A', 'B', 'C', 'D', 'E']);
  assert.ok(rowsOf(pfp).every((row) => row.querySelector('.pfp-handle')),
      'every card has its ≡');
  const {x, y} = middleOf(3);
  const at = lift(pfp, 'A', x + 20, y + 10);
  assert.deepEqual(rowsOf(pfp).map((row) => row.style.transform), [
    'translate(20px, 210px)',
    'translate(-300px, 0px)',
    'translate(-300px, 0px)',
    'translate(600px, -200px)',
    '',
  ]);
  drop(pfp, at);
  await waitFor(() => labels(pfp)[0] === 'B');
  assert.deepEqual(labels(pfp), ['B', 'C', 'D', 'A', 'E']);
  const stored = (await storedRecords(pfp))
      .sort((a, b) => a.sortOrder - b.sortOrder).map((page) => page.title);
  assert.deepEqual(stored, ['B', 'C', 'D', 'A', 'E']);
});

test('over a gap or the empty end of the last line, the nearest place ' +
    'is taken; back up the grid the cards slide the other way', async () => {
  const pfp = await openCards({pages: PAGES});
  // Right of E, where the second line has no card.
  const at = lift(pfp, 'A', boxOf(5).left + 100, boxOf(5).top + 50);
  drop(pfp, at);
  await waitFor(() => labels(pfp)[0] === 'B');
  assert.deepEqual(labels(pfp), ['B', 'C', 'D', 'E', 'A']);

  // From the end to the gap between the first two cards: the first
  // card's place is nearer to its right edge than the second's.
  const {y} = middleOf(0);
  const back = lift(pfp, 'A', LEFT + WIDTH + 4, y);
  assert.deepEqual(rowsOf(pfp).map((row) => row.style.transform), [
    'translate(300px, 0px)',
    'translate(300px, 0px)',
    'translate(-600px, 200px)',
    'translate(300px, 0px)',
    'translate(-151px, -200px)',
  ]);
  drop(pfp, back);
  await waitFor(() => labels(pfp)[0] === 'A');
  assert.deepEqual(labels(pfp), ['A', 'B', 'C', 'D', 'E']);
});

test('a card stays among its own part: pinned cards first', async () => {
  const pfp = await openCards({pages: [
    {...PAGES[0], pinned: true},
    ...PAGES.slice(1),
  ]});
  const at = lift(pfp, 'D', middleOf(0).x, middleOf(0).y);
  drop(pfp, at);
  await waitFor(() => labels(pfp)[1] === 'D');
  assert.deepEqual(labels(pfp), ['A', 'D', 'B', 'C', 'E']);
});

test('a folder card\'s middle takes a page into it; its sides are places',
    async () => {
      const pfp = await openCards({
        pages: PAGES.slice(0, 4),
        folders: [{id: 'f-art', name: 'Art', sortOrder: 2500}],
      });
      assert.deepEqual(labels(pfp), ['A', 'B', '[Art]', 'C', 'D']);
      const folder = boxOf(2);
      const y = folder.top + HEIGHT / 2;
      // The pointer, not the card's centre, aims at a folder, as in the
      // table. Its left quarter: a place, the page moves in the list.
      lift(pfp, 'A', middleOf(1).x, middleOf(1).y);
      pointer(pfp, 'pointermove', pfp.document,
          {clientX: folder.left + 20, clientY: y});
      assert.equal(pfp.$('.pfp-drop-target'), null);
      assert.equal(pfp.$('.pfp-row-placeholder'), null);
      const middle = {x: folder.left + WIDTH / 2, y};
      pointer(pfp, 'pointermove', pfp.document,
          {clientX: middle.x, clientY: middle.y});
      assert.equal(labelOf(pfp.$('.pfp-drop-target')), '[Art]');
      assert.equal(pfp.$('.pfp-live').textContent, 'Move into Art');
      drop(pfp, middle);
      await waitFor(() => !labels(pfp).includes('A'));
      const a = (await storedRecords(pfp)).find((page) => page.title === 'A');
      assert.equal(a.folderId, 'f-art');
    });
