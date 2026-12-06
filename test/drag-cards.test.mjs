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

async function openCards({pages, folders = [], phone = false,
  view = 'cards'}) {
  const indexedDB = await seededDatabase(pages);
  await seedFolders(indexedDB, folders);
  const pfp = loadScript({
    url: LIST_URL,
    title: 'Page not found | Danbooru',
    body: danbooruBody(NOT_FOUND),
    fetch: () => new Promise(() => {}),
    reducedMotion: true,
    phone,
    indexedDB,
  });
  opened.push(pfp);
  await pageReady(pfp);
  await waitFor(() => pfp.$('.pfp-list tbody tr.pfp-row'));
  pfp.$(`.pfp-view-${view}`).click();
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

/**
 * Waits for a move to be saved: the cards are put in their new order at
 * once, and ≡ takes no press until the save is done (state.committing).
 */
async function saved(pfp, order) {
  await waitFor(async () => {
    const stored = (await storedRecords(pfp))
        .filter((page) => !page.folderId && !page.deletedAt)
        .sort((x, y) => x.sortOrder - y.sortOrder).map((page) => page.title);
    return JSON.stringify(stored) ===
      JSON.stringify(order.filter((label) => !label.startsWith('[')));
  });
  await settle(5);
  assert.deepEqual(labels(pfp), order);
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

test('small cards are dragged on the grid too (G.3)', async () => {
  const pfp = await openCards({pages: PAGES, view: 'compact'});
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
  await saved(pfp, ['B', 'C', 'D', 'A', 'E']);
});

test('over a gap or the empty end of the last line, the nearest place ' +
    'is taken; back up the grid the cards slide the other way', async () => {
  const pfp = await openCards({pages: PAGES});
  // Right of E, where the second line has no card.
  const at = lift(pfp, 'A', boxOf(5).left + 100, boxOf(5).top + 50);
  drop(pfp, at);
  await saved(pfp, ['B', 'C', 'D', 'E', 'A']);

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

/**
 * Presses a card's ≡ and returns a mover that puts the card's centre at
 * (x, y), as lift does, without letting go.
 */
function grab(pfp, label) {
  const i = indexOf(pfp, label);
  const {left, top} = boxOf(i);
  const grip = {x: left + WIDTH - 15, y: top + HEIGHT - 15};
  const centre = {x: left + WIDTH / 2, y: top + HEIGHT / 2};
  pointer(pfp, 'pointerdown', rowsOf(pfp)[i].querySelector('.pfp-handle'),
      {clientX: grip.x, clientY: grip.y});
  let at = grip;
  const centreTo = (x, y) => {
    at = {x: grip.x + x - centre.x, y: grip.y + y - centre.y};
    pointer(pfp, 'pointermove', pfp.document, {clientX: at.x, clientY: at.y});
  };
  return {centre, centreTo, at: () => at};
}

/** Glides the card's centre in steps of 8px, calling `each` after each. */
function glide(mover, from, to, each) {
  const steps = Math.ceil(Math.hypot(to.x - from.x, to.y - from.y) / 8);
  for (let k = 1; k <= steps; k++) {
    mover.centreTo(from.x + (to.x - from.x) * k / steps,
        from.y + (to.y - from.y) * k / steps);
    each();
  }
}

const WITH_FOLDER = {
  // A [F] B / C D E / G H
  pages: ['A', 'B', 'C', 'D', 'E', 'G', 'H'].map((title, i) => ({
    url: `/posts?tags=${title.toLowerCase()}`,
    title,
    sortOrder: 1000 * (i + 1),
  })),
  folders: [{id: 'f', name: 'F', sortOrder: 1500}],
};

async function folderOf(pfp, title) {
  return (await storedRecords(pfp)).find((page) => page.title === title)
      .folderId;
}

test('a card goes into a folder\'s card from any side, its centre over ' +
    'the middle; the folder keeps its place under the card', async () => {
  // Final review GR1: judged by the pointer at the card's corner, the
  // folder slid away from the card coming from its right or from below.
  const pfp = await openCards(WITH_FOLDER);
  assert.deepEqual(labels(pfp), ['A', '[F]', 'B', 'C', 'D', 'E', 'G', 'H']);
  // From its right, from below, from below right, two lines down, and
  // from its left last (A comes before it, and leaving keeps F second).
  for (const label of ['B', 'D', 'E', 'H', 'A']) {
    const folderRow = () => rowsOf(pfp)[indexOf(pfp, '[F]')];
    const folder = indexOf(pfp, '[F]');
    const mover = grab(pfp, label);
    const goal = middleOf(folder);
    const home = boxOf(folder);
    let centre = mover.centre;
    // A card crossed on the way may take its place and shift the folder
    // along; over the folder's own place, the folder is there.
    glide(mover, mover.centre, goal, () => {
      const at = mover.at();
      centre = {x: at.x - WIDTH / 2 + 15, y: at.y - HEIGHT / 2 + 15};
      if (centre.x >= home.left && centre.x <= home.left + WIDTH &&
          centre.y >= home.top && centre.y <= home.top + HEIGHT) {
        assert.equal(folderRow().style.transform, '',
            `${label}: the folder stays put under the card`);
      }
    });
    assert.equal(labelOf(pfp.$('.pfp-drop-target')), '[F]', label);
    assert.equal(pfp.$('.pfp-live').textContent, 'Move into F');
    const lifted = pfp.$('.pfp-row-dragging');
    assert.ok(lifted.classList.contains('pfp-row-filing'));
    assert.ok(!lifted.classList.contains('pfp-row-placeholder'));
    assert.match(lifted.style.transform, /^translate.* scale\(0\.5\)$/,
        'the card follows the pointer at half its size');
    drop(pfp, mover.at());
    await waitFor(() => !labels(pfp).includes(label));
    assert.equal(await folderOf(pfp, label), 'f', label);
  }
  assert.deepEqual(labels(pfp), ['[F]', 'C', 'G']);
});

test('a card before a folder may pass it by and come back into it from ' +
    'below: the folder steps back for the place after it, then home',
async () => {
  // Re-review: for a card that comes before the folder, a centre on the
  // folder's lower right is the place after the folder, so the folder
  // steps back one place, as any card would; its middle takes it home.
  const pfp = await openCards(WITH_FOLDER);
  const folderRow = () => rowsOf(pfp)[indexOf(pfp, '[F]')];
  const mover = grab(pfp, 'A');
  const below = middleOf(4);
  glide(mover, mover.centre, below, () => {});
  assert.equal(folderRow().style.transform, 'translate(-300px, 0px)',
      'A is placed after D: the folder steps back');
  const up = {x: middleOf(1).x, y: boxOf(1).top + HEIGHT - 20};
  glide(mover, below, up, () => {});
  assert.equal(pfp.$('.pfp-drop-target'), null);
  assert.equal(folderRow().style.transform, 'translate(-300px, 0px)',
      'on the folder\'s lower edge: after it');
  glide(mover, up, middleOf(1), () => {});
  assert.equal(labelOf(pfp.$('.pfp-drop-target')), '[F]');
  assert.equal(folderRow().style.transform, '', 'home, under the card');
  drop(pfp, mover.at());
  await waitFor(() => !labels(pfp).includes('A'));
  assert.equal(await folderOf(pfp, 'A'), 'f');
});

test('a folder card\'s sides are places: nearer its top left corner ' +
    'before it, else after it', async () => {
  const before = await openCards(WITH_FOLDER);
  // D comes after the folder; its centre on the folder's top left.
  const d = grab(before, 'D');
  d.centreTo(boxOf(1).left + 30, boxOf(1).top + 20);
  assert.equal(before.$('.pfp-drop-target'), null);
  drop(before, d.at());
  await waitFor(() => labels(before)[1] === 'D');
  assert.deepEqual(labels(before),
      ['A', 'D', '[F]', 'B', 'C', 'E', 'G', 'H']);
  assert.equal(await folderOf(before, 'D'), undefined);

  const after = await openCards(WITH_FOLDER);
  // A comes before it; its centre on the folder's bottom right.
  const a = grab(after, 'A');
  a.centreTo(boxOf(1).left + WIDTH - 30, boxOf(1).top + HEIGHT - 20);
  assert.equal(after.$('.pfp-drop-target'), null);
  drop(after, a.at());
  await waitFor(() => labels(after)[0] === '[F]');
  assert.deepEqual(labels(after), ['[F]', 'A', 'B', 'C', 'D', 'E', 'G', 'H']);
});

test('the list\'s bottom is judged by the card\'s centre, not by the ' +
    'pointer at its corner', async () => {
  // Final review GR2: laid on the last line, a card had the pointer below
  // the list, and "Out of the list" moved nothing.
  const pfp = await openCards({
    pages: PAGES,
    folders: [{id: 'f', name: 'F', sortOrder: 9000}],
  });
  assert.deepEqual(labels(pfp), ['A', 'B', 'C', 'D', 'E', '[F]']);
  const mover = grab(pfp, 'A');
  mover.centreTo(boxOf(3).left + WIDTH / 2, boxOf(3).top + HEIGHT - 20);
  const tbody = pfp.$('tbody').getBoundingClientRect();
  assert.ok(mover.at().y > tbody.bottom, 'the pointer is below the list');
  assert.equal(pfp.$('.pfp-row-placeholder'), null);
  assert.equal(pfp.$('.pfp-drag-pill').hidden, true);
  drop(pfp, mover.at());
  await saved(pfp, ['B', 'C', 'D', 'A', 'E', '[F]']);
  // Well below it, the card goes home and nothing moves.
  const away = grab(pfp, 'B');
  away.centreTo(boxOf(4).left + WIDTH / 2, tbody.bottom + 40);
  assert.ok(pfp.$('.pfp-row-dragging.pfp-row-placeholder'));
  drop(pfp, away.at());
  await waitFor(() => !pfp.$('.pfp-row-dragging'));
  assert.deepEqual(labels(pfp), ['B', 'C', 'D', 'A', 'E', '[F]']);
});

test('Esc puts every card back where it was', async () => {
  const pfp = await openCards({pages: PAGES});
  const mover = grab(pfp, 'A');
  mover.centreTo(middleOf(4).x, middleOf(4).y);
  assert.ok(rowsOf(pfp).filter((row) => row.style.transform).length > 2);
  pfp.document.dispatchEvent(new pfp.window.KeyboardEvent('keydown',
      {key: 'Escape', bubbles: true}));
  await waitFor(() => !pfp.$('.pfp-row-dragging'));
  assert.deepEqual(rowsOf(pfp).map((row) => row.style.transform),
      ['', '', '', '', '']);
  assert.deepEqual(labels(pfp), ['A', 'B', 'C', 'D', 'E']);
  const stored = (await storedRecords(pfp))
      .sort((a, b) => a.sortOrder - b.sortOrder).map((page) => page.title);
  assert.deepEqual(stored, ['A', 'B', 'C', 'D', 'E']);
});

test('several ticked cards go into a folder\'s card under the pointer, ' +
    'and wait in their places meanwhile', async () => {
  const pfp = await openCards(WITH_FOLDER);
  for (const label of ['C', 'D']) {
    rowsOf(pfp)[indexOf(pfp, label)].querySelector('.pfp-select').click();
  }
  const mover = grab(pfp, 'D');
  const goal = middleOf(1);
  pointer(pfp, 'pointermove', pfp.document,
      {clientX: goal.x, clientY: goal.y});
  assert.equal(labelOf(pfp.$('.pfp-drop-target')), '[F]');
  assert.ok(pfp.$('.pfp-row-dragging').classList
      .contains('pfp-row-placeholder'));
  assert.equal(rowsOf(pfp)[indexOf(pfp, '[F]')].style.transform, '');
  drop(pfp, goal);
  await waitFor(() => !labels(pfp).includes('D'));
  assert.equal(await folderOf(pfp, 'C'), 'f');
  assert.equal(await folderOf(pfp, 'D'), 'f');
  void mover;
});

test('a phone keeps its cards one under another, whatever was picked',
    async () => {
      const pfp = await openCards({pages: PAGES, phone: true});
      const mover = grab(pfp, 'A');
      mover.centreTo(middleOf(1).x + 40, middleOf(1).y);
      assert.match(pfp.$('.pfp-row-dragging').style.transform,
          /^translateY\(/);
      pfp.document.dispatchEvent(new pfp.window.KeyboardEvent('keydown',
          {key: 'Escape', bubbles: true}));
      await waitFor(() => !pfp.$('.pfp-row-dragging'));
    });
