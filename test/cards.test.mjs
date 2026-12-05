/**
 * Feature G (G.1): the list page's switch between a table and cards. The
 * cards themselves are CSS (checked in headless Chrome: jsdom computes no
 * layout); here, the switch, what it remembers, and that the rows are the
 * same rows either way.
 */
import {test, after} from 'node:test';
import assert from 'node:assert/strict';
import {
  loadScript, danbooruBody, NOT_FOUND, LIST_URL, seededDatabase, settle,
  waitFor, pageReady, jsonResponse,
} from './harness.mjs';

const opened = [];
after(async () => {
  await settle(20);
  for (const pfp of opened) pfp.close();
});

async function openList(indexedDB) {
  const pfp = loadScript({
    url: LIST_URL,
    title: 'Page not found | Danbooru',
    body: danbooruBody(NOT_FOUND),
    fetch: async () => jsonResponse([]),
    indexedDB,
  });
  opened.push(pfp);
  await pageReady(pfp);
  await waitFor(() => pfp.$('.pfp-list tbody tr.pfp-row'));
  return pfp;
}

const FIELDS = [
  {url: '/posts?tags=touhou', title: 'Touhou', memo: 'every morning'},
  {url: '/pools/5', title: 'A pool'},
  {url: '/wiki_pages/howto:tag', title: 'How to tag'},
];

const pressed = (pfp) => pfp.$$('.pfp-view-switch button')
    .map((button) => button.getAttribute('aria-pressed'));
const rowIds = (pfp) => pfp.$$('tbody tr.pfp-row').map((row) => row.dataset.id);

test('the list starts as a table; Cards turns it into cards, and back',
    async () => {
  const pfp = await openList(await seededDatabase(FIELDS));
  const group = pfp.$('.pfp-view-switch');
  assert.equal(group.getAttribute('role'), 'group');
  assert.equal(group.getAttribute('aria-label'), 'View');
  assert.equal(group.closest('.pfp-sort-row').lastElementChild, group,
      'beside the direction chip');
  assert.deepEqual(
      pfp.$$('.pfp-view-switch button').map((b) => b.getAttribute('aria-label')),
      ['Show as a table', 'Show as cards', 'Show as small cards']);
  const page = pfp.$('.pfp-page');
  assert.equal(page.classList.contains('pfp-cards'), false);
  assert.deepEqual(pressed(pfp), ['true', 'false', 'false']);
  const rows = rowIds(pfp);
  pfp.$('.pfp-select').click();

  pfp.$('.pfp-view-cards').click();
  assert.equal(page.classList.contains('pfp-cards'), true);
  assert.deepEqual(pressed(pfp), ['false', 'true', 'false']);
  assert.deepEqual(rowIds(pfp), rows, 'the same rows');
  assert.equal(pfp.$('.pfp-select').checked, true, 'the tick stays');
  assert.equal(pfp.$('.pfp-memo-text').textContent, 'every morning');

  pfp.$('.pfp-view-table').click();
  assert.equal(page.classList.contains('pfp-cards'), false);
  assert.deepEqual(pressed(pfp), ['true', 'false', 'false']);
});

test('the view picked is remembered in this browser', async () => {
  const indexedDB = await seededDatabase(FIELDS);
  const first = await openList(indexedDB);
  first.$('.pfp-view-cards').click();
  await waitFor(async () =>
    (await first.probe('getSettings')()).listLayout === 'cards');
  // Pressing the one in use saves nothing more and changes nothing.
  first.$('.pfp-view-cards').click();
  assert.deepEqual(pressed(first), ['false', 'true', 'false']);

  const second = await openList(indexedDB);
  assert.equal(second.$('.pfp-page').classList.contains('pfp-cards'), true);
  assert.deepEqual(pressed(second), ['false', 'true', 'false']);
  second.$('.pfp-view-table').click();
  await waitFor(async () =>
    (await second.probe('getSettings')()).listLayout === 'table');
  const third = await openList(indexedDB);
  assert.equal(third.$('.pfp-page').classList.contains('pfp-cards'), false);
});
