/**
 * Feature G, G.3: small cards, the view switch's third view; the memo
 * popover they open in place of the memo; and the type chips' colours,
 * on the list, in the quick panel and in the save dialog. The cards'
 * layout and the colours themselves are CSS (checked in headless Chrome:
 * jsdom computes no layout); here, the switch, the menus, the popover and
 * the chips' types.
 */
import {test, after} from 'node:test';
import assert from 'node:assert/strict';
import {
  BASE_TIME, LIST_URL, NOT_FOUND, SITE, danbooruBody, loadScript, pageReady,
  press, seededDatabase, settle, storedRecords, waitFor,
} from './harness.mjs';

const opened = [];
after(async () => {
  await settle(20);
  for (const pfp of opened) pfp.close();
});

/**
 * Folders straight into the script's database, as they would be stored.
 * @param {!IDBFactory} indexedDB
 * @param {!Array<!Object>} folders
 */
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

/**
 * The list page with these pages and folders stored.
 * @param {!Object} stored
 * @param {!Object=} options loadScript's.
 */
async function openList({pages = [], folders = [], indexedDB = null},
    options = {}) {
  const db = indexedDB ?? await seededDatabase(pages);
  if (folders.length) await seedFolders(db, folders);
  const pfp = loadScript({
    url: LIST_URL,
    title: 'Page not found | Danbooru',
    body: danbooruBody(NOT_FOUND),
    fetch: () => new Promise(() => {}),
    confirm: true,
    ...options,
    indexedDB: db,
  });
  opened.push(pfp);
  await pageReady(pfp);
  await waitFor(() => pfp.$('.pfp-list tbody tr.pfp-row'));
  return pfp;
}

const SAMPLE = {
  folders: [{id: 'f-art', name: 'Art', sortOrder: 1500}],
  pages: [
    {url: '/posts?tags=touhou', title: 'Touhou', memo: 'every morning\nand night',
      sortOrder: 1000},
    {url: '/pools/5', title: 'A pool', sortOrder: 2000},
    {url: '/users/7', title: 'Someone', sortOrder: 3000},
  ],
};

const pressed = (pfp) => pfp.$$('.pfp-view-switch button')
    .map((button) => button.getAttribute('aria-pressed'));
const rowOf = (pfp, title) => pfp.$$('tbody tr.pfp-row').find((row) =>
  (row.querySelector('.pfp-col-title > a')?.textContent ?? '') === title ||
  row.querySelector('.pfp-folder-link')?.textContent === title);
const menuLabels = (pfp) =>
  pfp.$$('.pfp-menu-item').map((item) => item.textContent);
const memoButton = (pfp) =>
  rowOf(pfp, 'Touhou').querySelector('.pfp-memo-toggle');
const popover = (pfp) => pfp.$('.pfp-memo-pop');
const popButton = (pfp, label) => pfp.$$('.pfp-memo-pop-button')
    .find((button) => button.getAttribute('aria-label') === `${label} memo`);
const toast = (pfp) => pfp.$('#pfp-toast')?.textContent ?? '';
const undo = (pfp) => pfp.$('#pfp-toast .pfp-toast-action');

/** Switches the list to small cards. */
function toSmallCards(pfp) {
  pfp.$('.pfp-view-compact').click();
}

test('Small cards is the switch\'s third view, cards with less on them, ' +
    'and is remembered', async () => {
  const indexedDB = await seededDatabase(SAMPLE.pages);
  const pfp = await openList({indexedDB});
  const page = pfp.$('.pfp-page');
  assert.equal(pfp.$('.pfp-view-compact').getAttribute('aria-label'),
      'Show as small cards');
  toSmallCards(pfp);
  assert.deepEqual(pressed(pfp), ['false', 'false', 'true']);
  assert.equal(page.classList.contains('pfp-cards'), true,
      'the cards\' rules hold');
  assert.equal(page.classList.contains('pfp-compact'), true);
  await waitFor(async () =>
    (await pfp.probe('getSettings')()).listLayout === 'compact');

  pfp.$('.pfp-view-cards').click();
  assert.equal(page.classList.contains('pfp-compact'), false);
  assert.equal(page.classList.contains('pfp-cards'), true);
  toSmallCards(pfp);
  await waitFor(async () =>
    (await pfp.probe('getSettings')()).listLayout === 'compact');

  const again = await openList({indexedDB});
  assert.deepEqual(pressed(again), ['false', 'false', 'true']);
  assert.equal(again.$('.pfp-page').classList.contains('pfp-compact'), true);
});

test('on small cards ⋯ leads with Edit and Remove, a folder\'s with ' +
    'Rename and Remove, as on a phone', async () => {
  const pfp = await openList(SAMPLE);
  rowOf(pfp, 'A pool').querySelector('.pfp-row-menu-button').click();
  assert.equal(menuLabels(pfp).includes('Edit'), false, 'not in the table');
  pfp.$('.pfp-row-menu-button').click();

  toSmallCards(pfp);
  rowOf(pfp, 'A pool').querySelector('.pfp-row-menu-button').click();
  assert.deepEqual(menuLabels(pfp).slice(0, 2), ['Edit', 'Remove']);
  press(pfp, 'Escape');
  rowOf(pfp, 'Art').querySelector('.pfp-row-menu-button').click();
  assert.deepEqual(menuLabels(pfp).slice(0, 2), ['Rename', 'Remove']);
  press(pfp, 'Escape');

  rowOf(pfp, 'A pool').querySelector('.pfp-row-menu-button').click();
  pfp.$$('.pfp-menu-item').find((item) => item.textContent === 'Edit')
      .click();
  await waitFor(() => pfp.$('#pfp-dialog'));
  assert.equal(pfp.$('#pfp-dialog input[name=title]').value, 'A pool');
});

test('a small card\'s memo button opens its memo in a popover; Esc, a ' +
    'second press or a press outside close it', async () => {
  const pfp = await openList(SAMPLE);
  // In the table the button is the phone's, which unfolds the memo.
  toSmallCards(pfp);
  const button = memoButton(pfp);
  assert.equal(button.title, 'Memo');
  assert.equal(button.getAttribute('aria-label'), 'Memo of "Touhou"');
  assert.equal(button.getAttribute('aria-haspopup'), 'dialog');
  button.focus();
  button.click();
  const pop = popover(pfp);
  assert.ok(pop);
  assert.equal(pop.getAttribute('role'), 'dialog');
  assert.equal(pop.getAttribute('aria-label'), 'Memo of "Touhou"');
  assert.equal(pop.querySelector('.pfp-memo-pop-text').textContent,
      'every morning\nand night');
  assert.equal(pfp.$(`#${pop.getAttribute('aria-describedby')}`),
      pop.querySelector('.pfp-memo-pop-text'));
  assert.deepEqual(
      pfp.$$('.pfp-memo-pop-button').map((each) =>
        [each.getAttribute('aria-label'), each.title, each.textContent]),
      [['Edit memo', 'Edit memo', ''], ['Remove memo', 'Remove memo', '']],
      'icons, named');
  assert.equal(button.getAttribute('aria-expanded'), 'true');
  assert.equal(pfp.document.activeElement, popButton(pfp, 'Edit'));
  assert.equal(rowOf(pfp, 'Touhou').classList.contains('pfp-memo-open'),
      false, 'not unfolded under the title as on a phone');

  // Tab goes round its buttons and the text (a long memo scrolls by the
  // keyboard), and no key reaches the page behind.
  const text = pop.querySelector('.pfp-memo-pop-text');
  assert.equal(text.tabIndex, 0);
  assert.equal(text.getAttribute('role'), 'document');
  assert.equal(text.getAttribute('aria-label'), 'Memo');
  const tab = press(pfp, 'Tab');
  assert.equal(tab.defaultPrevented, true);
  assert.equal(pfp.document.activeElement, popButton(pfp, 'Remove'));
  press(pfp, 'Tab');
  assert.equal(pfp.document.activeElement, text);
  press(pfp, 'Tab');
  assert.equal(pfp.document.activeElement, popButton(pfp, 'Edit'));
  press(pfp, 'Tab', {shiftKey: true});
  assert.equal(pfp.document.activeElement, text);
  press(pfp, 'Tab', {shiftKey: true});
  assert.equal(pfp.document.activeElement, popButton(pfp, 'Remove'));

  press(pfp, 'Escape');
  assert.equal(popover(pfp), null);
  assert.equal(button.getAttribute('aria-expanded'), 'false');
  assert.equal(pfp.document.activeElement, button);

  button.click();
  assert.ok(popover(pfp));
  button.click();
  assert.equal(popover(pfp), null, 'a second press closes it');

  button.click();
  pfp.$('h1, .pfp-page').dispatchEvent(
      new pfp.window.MouseEvent('pointerdown', {bubbles: true}));
  assert.equal(popover(pfp), null, 'a press outside closes it');

  // One popup at a time: ⋯ closes the memo.
  button.click();
  rowOf(pfp, 'Touhou').querySelector('.pfp-row-menu-button').click();
  assert.equal(popover(pfp), null);
  assert.ok(pfp.$('.pfp-menu'));
});

test('a reload behind an open popover hands the focus back to the ' +
    'memo button', async () => {
  const pfp = await openList(SAMPLE);
  toSmallCards(pfp);
  memoButton(pfp).click();
  assert.equal(pfp.document.activeElement, popButton(pfp, 'Edit'));
  const before = memoButton(pfp);
  pfp.probe('notifyPagesChanged')();
  await waitFor(() => memoButton(pfp) !== before);
  await waitFor(() => pfp.document.activeElement === memoButton(pfp));
  assert.equal(popover(pfp), null);
});

test('the popover\'s Edit opens the save dialog at the memo\'s end',
    async () => {
  const pfp = await openList(SAMPLE);
  toSmallCards(pfp);
  memoButton(pfp).click();
  popButton(pfp, 'Edit').click();
  assert.equal(popover(pfp), null);
  await waitFor(() => pfp.$('#pfp-dialog'));
  const memo = pfp.$('#pfp-dialog textarea[name=memo]');
  await waitFor(() => pfp.document.activeElement === memo);
  assert.equal(memo.selectionStart, memo.value.length);
});

test('the popover\'s Remove takes the memo away and leaves the page; ' +
    'Undo puts it back', async () => {
  const pfp = await openList(SAMPLE);
  toSmallCards(pfp);
  memoButton(pfp).click();
  popButton(pfp, 'Remove').click();
  assert.equal(popover(pfp), null);
  await waitFor(() => toast(pfp) === 'Memo removed.Undo');
  const memoOf = async () => (await storedRecords(pfp))
      .find((record) => record.title === 'Touhou');
  assert.equal((await memoOf()).memo, '');
  assert.equal((await memoOf()).deletedAt, null, 'the page stays');
  await waitFor(() => !memoButton(pfp));
  assert.equal(pfp.document.activeElement,
      rowOf(pfp, 'Touhou').querySelector('.pfp-row-menu-button'),
      'the focus stays on the card');

  undo(pfp).click();
  await waitFor(() => toast(pfp) === 'Memo put back.');
  assert.equal((await memoOf()).memo, 'every morning\nand night');
  await waitFor(() => memoButton(pfp));
});

test('Remove and Undo leave a memo written meanwhile as it is',
    async () => {
  const pfp = await openList(SAMPLE);
  toSmallCards(pfp);
  const idOf = async () => (await storedRecords(pfp))
      .find((record) => record.title === 'Touhou').id;
  const memoOf = async () => (await storedRecords(pfp))
      .find((record) => record.title === 'Touhou').memo;
  // Undo after another tab wrote a new memo: the new one stays.
  memoButton(pfp).click();
  popButton(pfp, 'Remove').click();
  await waitFor(() => toast(pfp) === 'Memo removed.Undo');
  await pfp.probe('updatePage')(1, await idOf(), {memo: 'written since'});
  undo(pfp).click();
  await waitFor(() => toast(pfp) ===
      'The memo was changed meanwhile, so it was left as it is.');
  assert.equal(await memoOf(), 'written since');

  // Remove after another tab changed it, before this list read it again.
  pfp.probe('notifyPagesChanged')();
  await waitFor(() => memoButton(pfp));
  memoButton(pfp).click();
  await pfp.probe('updatePage')(1, await idOf(), {memo: 'newer still'});
  popButton(pfp, 'Remove').click();
  await waitFor(() => toast(pfp) ===
      'The memo was changed meanwhile, so it was left as it is.');
  assert.equal(await memoOf(), 'newer still');
});

test('on a phone the memo button still unfolds the memo, whatever view ' +
    'was picked on a PC', async () => {
  const indexedDB = await seededDatabase(SAMPLE.pages);
  const pc = await openList({indexedDB});
  toSmallCards(pc);
  await waitFor(async () =>
    (await pc.probe('getSettings')()).listLayout === 'compact');
  const pfp = await openList({indexedDB}, {phone: true});
  const button = memoButton(pfp);
  button.click();
  assert.equal(popover(pfp), null);
  assert.equal(rowOf(pfp, 'Touhou').classList.contains('pfp-memo-open'),
      true);
  assert.equal(button.getAttribute('aria-expanded'), 'true');
  assert.equal(button.hasAttribute('aria-haspopup'), false);

  // The window widening to a PC's: the memo folds, and the button now
  // opens the popover.
  pfp.setPhone(false);
  assert.equal(rowOf(pfp, 'Touhou').classList.contains('pfp-memo-open'),
      false);
  assert.equal(button.getAttribute('aria-expanded'), 'false');
  assert.equal(button.getAttribute('aria-haspopup'), 'dialog');
  button.click();
  assert.ok(popover(pfp));
  // And narrowing again: the popover closes.
  pfp.setPhone(true);
  assert.equal(popover(pfp), null);
  assert.equal(button.hasAttribute('aria-haspopup'), false);
});

test('a small card\'s type chip that does not fit keeps four letters, ' +
    'its whole name in the tooltip and for a screen reader', async () => {
  const pfp = await openList(SAMPLE);
  // jsdom lays nothing out: a chip of more than five letters stands for
  // one too wide for its card.
  const proto = pfp.window.HTMLElement.prototype;
  Object.defineProperty(proto, 'scrollWidth', {configurable: true,
    get() {
      return this.classList.contains('pfp-chip') ?
          this.textContent.length * 10 : 0;
    }});
  Object.defineProperty(proto, 'clientWidth', {configurable: true,
    get() {
      return this.classList.contains('pfp-chip') ? 50 : 0;
    }});
  const chip = () => rowOf(pfp, 'Touhou').querySelector('.pfp-chip');
  assert.equal(chip().textContent, 'post-search', 'whole in the table');
  toSmallCards(pfp);
  assert.deepEqual(
      [...chip().children].map((each) =>
        [each.textContent, each.getAttribute('aria-hidden'), each.className]),
      [['post…', 'true', ''], ['post-search', null, 'pfp-chip-name']]);
  assert.equal(chip().title, 'post-search');
  assert.equal(chip().dataset.type, 'post-search', 'its colour stays');
  // A pool fits.
  assert.equal(rowOf(pfp, 'A pool').querySelector('.pfp-chip').textContent,
      'pool');
  // Back to cards: whole again.
  pfp.$('.pfp-view-cards').click();
  assert.equal(chip().textContent, 'post-search');
  assert.equal(chip().hasAttribute('title'), false);
  // A reload in small cards cuts the new rows' chips too.
  toSmallCards(pfp);
  const before = chip();
  pfp.probe('notifyPagesChanged')();
  await waitFor(() => chip() !== before);
  assert.equal(chip().title, 'post-search');
});

test('each type chip names its type for its colour: the list, the ' +
    'quick panel and the save dialog', async () => {
  const pfp = await openList(SAMPLE);
  const types = (selector) => pfp.$$(selector).map((chip) =>
    [chip.textContent, chip.dataset.type ?? null]);
  assert.deepEqual(types('.pfp-list .pfp-chip'), [
    ['post-search', 'post-search'], ['folder', null], ['pool', 'pool'],
    ['user', 'user'],
  ]);

  press(pfp, 'KeyL', {shiftKey: true});
  await waitFor(() => pfp.$$('.pfp-popover .pfp-chip').length);
  assert.deepEqual(types('.pfp-popover .pfp-chip').filter(([, type]) => type),
      [['post-search', 'post-search'], ['pool', 'pool'], ['user', 'user']]);
  press(pfp, 'Escape');

  const page = loadScript({
    url: `${SITE}/wiki_pages/howto:tag`,
    title: 'howto:tag | Danbooru Wiki',
    body: danbooruBody('<p>content</p>'),
  });
  opened.push(page);
  await pageReady(page);
  press(page, 'KeyB', {shiftKey: true});
  await waitFor(() => page.$('#pfp-dialog .pfp-chip')?.dataset.type);
  assert.equal(page.$('#pfp-dialog .pfp-chip').dataset.type, 'wiki');
  const url = page.$('#pfp-dialog input[name=url]');
  if (url) {
    url.value = 'https://example.com/';
    url.dispatchEvent(new page.window.Event('input', {bubbles: true}));
    await waitFor(() => page.$('#pfp-dialog .pfp-chip').textContent === '?');
    assert.equal(page.$('#pfp-dialog .pfp-chip').dataset.type, undefined);
  }
});
