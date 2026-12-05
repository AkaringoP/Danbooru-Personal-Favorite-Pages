/**
 * The list page's two layers (feature F, F.5a): the top of the list holds
 * the folders and the pages in no folder in one order, a folder its own
 * pages (/favorite_pages?folder=<id>); a filter at the top looks in every
 * folder; Unfiled shows only the pages in no folder.
 */
import {test, after} from 'node:test';
import assert from 'node:assert/strict';
import {
  BASE_TIME, LIST_URL, NOT_FOUND, SITE, danbooruBody,
  loadScript, pageReady, plain, putPageState, seededDatabase, settle,
  storedRecords, waitFor,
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
 * @param {string=} url
 */
async function openList({pages = [], folders = [], fetch}, url = LIST_URL) {
  const indexedDB = await seededDatabase(pages);
  await seedFolders(indexedDB, folders);
  const pfp = loadScript({
    url,
    title: 'Page not found | Danbooru',
    body: danbooruBody(NOT_FOUND),
    // The page's own checks never answer unless a test says so: an empty
    // answer would mark the pages stale while a test looks at the counts.
    fetch: fetch ?? (() => new Promise(() => {})),
    indexedDB,
  });
  opened.push(pfp);
  await pageReady(pfp);
  await waitFor(() => pfp.$('.pfp-list > *'));
  return pfp;
}

/** Two folders among three pages in no folder, and three filed pages. */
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
const countLine = (pfp) => pfp.$('.pfp-count-wide').textContent;
const folderRow = (pfp, name) => rowsOf(pfp).find((row) =>
  labelOf(row) === `[${name}]`);

function type(pfp, field, value) {
  field.value = value;
  field.dispatchEvent(new pfp.window.Event('input', {bubbles: true}));
}

function toggle(pfp, box) {
  box.checked = !box.checked;
  box.dispatchEvent(new pfp.window.Event('change', {bubbles: true}));
}

test('the top of the list holds the folders and the pages in no folder ' +
    'in one custom order', async () => {
  const pfp = await openList(SAMPLE);
  assert.deepEqual(labels(pfp),
      ['Loose A', '[Art]', 'Loose B', 'Loose C', '[Tag gardening]']);
  assert.equal(countLine(pfp), '2 folders, 3 saved pages');
  const art = folderRow(pfp, 'Art');
  assert.equal(art.querySelector('.pfp-folder-count').textContent, '2 pages');
  assert.equal(art.querySelector('.pfp-select').getAttribute('aria-label'),
      'Select the folder "Art"');
  assert.equal(art.querySelector('.pfp-chip').textContent, 'folder');
  assert.equal(new URL(art.querySelector('.pfp-folder-link').href).search,
      '?folder=f-art');
  assert.ok(art.querySelector('.pfp-handle'), 'it can be dragged');
  const unfiled = pfp.$('.pfp-chip-toggle.pfp-unfiled-only');
  assert.equal(unfiled.hidden, false);
  assert.equal(unfiled.textContent, 'Unfiled3');
});

test('with no folders the list shows as before: no Unfiled chip, the ' +
    'old count', async () => {
  const pfp = await openList({pages: SAMPLE.pages.slice(0, 2)});
  assert.equal(pfp.$('.pfp-chip-toggle.pfp-unfiled-only').hidden, true);
  assert.equal(countLine(pfp), '2 saved pages');
  assert.equal(pfp.$('.pfp-page-heading').textContent, 'Favorite Pages');
});

test('a folder opens in the page: its pages, the path to it, its address ' +
    'and title; Back and the path go to the top', async () => {
  const pfp = await openList(SAMPLE);
  pfp.$('.pfp-filter').value = 'x';
  folderRow(pfp, 'Art').querySelector('.pfp-folder-link').click();
  await waitFor(() => labels(pfp)[0] === 'Artist one');
  assert.deepEqual(labels(pfp), ['Artist one', 'Topic nine']);
  assert.equal(new URL(pfp.window.location.href).search, '?folder=f-art');
  // The hidden ", folder " keeps a screen reader from running the two
  // names together (final review FR25).
  assert.equal(pfp.$('.pfp-page-heading').textContent,
      'Favorite Pages›, folder Art');
  assert.equal(pfp.$('.pfp-path-folder').getAttribute('dir'), 'auto');
  assert.equal(pfp.document.activeElement, pfp.$('.pfp-page-heading'));
  assert.equal(pfp.document.title, 'Art | Favorite Pages | Danbooru');
  assert.equal(countLine(pfp), '2 saved pages');
  assert.equal(pfp.$('.pfp-filter').value, '', 'the filter starts empty');
  assert.equal(pfp.$('.pfp-chip-toggle.pfp-unfiled-only').hidden, true);
  // Back.
  pfp.window.history.back();
  await waitFor(() => labels(pfp).length === 5);
  assert.equal(pfp.$('.pfp-page-heading').textContent, 'Favorite Pages');
  assert.equal(pfp.document.title, 'Favorite Pages | Danbooru');
  // Forward, then the path's first part.
  pfp.window.history.forward();
  await waitFor(() => labels(pfp).length === 2);
  pfp.$('.pfp-path-top').click();
  await waitFor(() => labels(pfp).length === 5);
  assert.equal(new URL(pfp.window.location.href).search, '');
});

test('a link with a modifier is left to the browser', async () => {
  const pfp = await openList(SAMPLE);
  const link = folderRow(pfp, 'Art').querySelector('.pfp-folder-link');
  const event = new pfp.window.MouseEvent('click',
      {bubbles: true, cancelable: true, ctrlKey: true});
  link.dispatchEvent(event);
  assert.equal(event.defaultPrevented, false);
  assert.equal(labels(pfp).length, 5);
});

test('opened at a folder\'s address, the list shows that folder; one ' +
    'removed meanwhile, the top', async () => {
  let pfp = await openList(SAMPLE, `${LIST_URL}?folder=f-tags`);
  await waitFor(() => labels(pfp)[0] === 'Tag wiki');
  assert.equal(countLine(pfp), '1 saved page');
  pfp = await openList({
    pages: SAMPLE.pages,
    folders: [...SAMPLE.folders,
      {id: 'f-old', name: '', sortOrder: 0, deletedAt: BASE_TIME,
        mergedInto: 'f-art'},
      {id: 'f-gone', name: '', sortOrder: 0, deletedAt: BASE_TIME}],
  }, `${LIST_URL}?folder=f-old`);
  await waitFor(() => labels(pfp)[0] === 'Artist one');
  assert.equal(new URL(pfp.window.location.href).search, '?folder=f-art',
      'a folder merged away: the one it went into');
  pfp = await openList({
    pages: SAMPLE.pages,
    folders: [...SAMPLE.folders,
      {id: 'f-gone', name: '', sortOrder: 0, deletedAt: BASE_TIME}],
  }, `${LIST_URL}?folder=f-gone`);
  await waitFor(() => labels(pfp).length === 5);
  assert.equal(new URL(pfp.window.location.href).search, '');
  assert.equal(pfp.$('#pfp-toast .pfp-toast-text')?.textContent,
      'That folder is not there any more.');
});

test('a folder removed while it is on view goes back to the top', async () => {
  const pfp = await openList(SAMPLE, `${LIST_URL}?folder=f-tags`);
  await waitFor(() => labels(pfp)[0] === 'Tag wiki');
  await pfp.probe('removeFolder')(1, 'f-tags');
  pfp.probe('notifyPagesChanged')();
  await waitFor(() => labels(pfp).length === 4);
  assert.deepEqual(labels(pfp), ['Loose A', '[Art]', 'Loose B', 'Loose C']);
  assert.equal(new URL(pfp.window.location.href).search, '');
});

test('a filter at the top looks in every folder and names each page\'s ' +
    'folder; in a folder it looks in that folder', async () => {
  const pfp = await openList(SAMPLE);
  type(pfp, pfp.$('.pfp-filter'), 'i');
  // The folders whose names hold it first (final review FR10), then the
  // pages in custom order across folders: each folder's at its place.
  assert.deepEqual(labels(pfp),
      ['[Tag gardening]', 'Artist one', 'Topic nine', 'Tag wiki']);
  assert.equal(countLine(pfp),
      '1 folder, 3 of 6 saved pages, in all folders');
  const folderLabel = rowsOf(pfp)[1].querySelector('.pfp-row-folder');
  assert.equal(folderLabel.textContent, 'Art');
  // A name keeps to its own direction (final review FR29).
  assert.equal(folderLabel.getAttribute('dir'), 'auto');
  assert.equal(new URL(folderLabel.href).search, '?folder=f-art');
  assert.equal(pfp.$$('.pfp-handle').length, 0, 'no moves in a filter');
  folderLabel.click();
  await waitFor(() => countLine(pfp) === '2 saved pages');
  assert.equal(pfp.$('.pfp-page-heading').textContent,
      'Favorite Pages›, folder Art');
  type(pfp, pfp.$('.pfp-filter'), 'topic');
  assert.deepEqual(labels(pfp), ['Topic nine']);
  assert.equal(countLine(pfp), '1 of 2 saved pages');
  assert.equal(rowsOf(pfp)[0].querySelector('.pfp-row-folder'), null,
      'no folder name inside it');
});

test('Unfiled shows only the pages in no folder, and no moves', async () => {
  const pfp = await openList(SAMPLE);
  toggle(pfp, pfp.$('#pfp-unfiled-only'));
  assert.deepEqual(labels(pfp), ['Loose A', 'Loose B', 'Loose C']);
  assert.equal(countLine(pfp), '3 of 6 saved pages, in no folder');
  assert.equal(pfp.$$('.pfp-handle').length, 0);
  type(pfp, pfp.$('.pfp-filter'), 'b');
  assert.deepEqual(labels(pfp), ['Loose B']);
  assert.equal(countLine(pfp), '1 of 6 saved pages, in no folder');
});

test('another order lists the folders first, then the pages', async () => {
  const pfp = await openList(SAMPLE);
  const sort = pfp.$('#pfp-sort');
  sort.value = 'title';
  sort.dispatchEvent(new pfp.window.Event('change', {bubbles: true}));
  assert.deepEqual(labels(pfp),
      ['[Art]', '[Tag gardening]', 'Loose A', 'Loose B', 'Loose C']);
  pfp.$('.pfp-sort-dir').click();
  assert.deepEqual(labels(pfp),
      ['[Tag gardening]', '[Art]', 'Loose C', 'Loose B', 'Loose A']);
});

test('a folder row counts its pages marked NEW and those that need a look; ' +
    'inside it the chips count its own', async () => {
  // Danbooru never answers, so the page's own checks change no state.
  const pfp = await openList({...SAMPLE, fetch: () => new Promise(() => {})});
  const ids = new Map((await storedRecords(pfp)).map((r) => [r.title, r.id]));
  await putPageState(pfp, [ids.get('Topic nine')], {unread: true});
  await putPageState(pfp, [ids.get('Artist one'), ids.get('Loose A')],
      {check: {checkedAt: BASE_TIME, deleted: true}});
  pfp.probe('notifyPagesChanged')();
  await waitFor(() => folderRow(pfp, 'Art')
      ?.querySelector('.pfp-status-new'));
  const counts = folderRow(pfp, 'Art').querySelector('.pfp-folder-count');
  assert.equal(counts.textContent, '2 pages1 NEW1 stale');
  assert.equal(pfp.$('.pfp-new-only').textContent, 'New items1');
  assert.equal(pfp.$('.pfp-stale-only').textContent, 'Stale2');
  folderRow(pfp, 'Art').querySelector('.pfp-folder-link').click();
  await waitFor(() => labels(pfp).length === 2);
  assert.equal(pfp.$('.pfp-stale-only').textContent, 'Stale1');
});

test('selecting all ticks the folders too (user request, 2026-12-05)',
    async () => {
      const pfp = await openList(SAMPLE);
      const all = pfp.$('.pfp-select-all');
      all.click();
      assert.equal(countLine(pfp), '2 folders and 3 saved pages selected');
      assert.equal(pfp.$$('.pfp-row-selected').length, 5);
      assert.ok(folderRow(pfp, 'Art').classList.contains('pfp-row-selected'));
    });

test('a folder\'s pin pins it among the top of the list', async () => {
  const pfp = await openList(SAMPLE);
  folderRow(pfp, 'Tag gardening').querySelector('.pfp-pin').click();
  await waitFor(() => labels(pfp)[0] === '[Tag gardening]');
  const folders = plain(await pfp.probe('listFolders')(1));
  assert.equal(folders.find((f) => f.id === 'f-tags').pinned, true);
  const pin = folderRow(pfp, 'Tag gardening').querySelector('.pfp-pin');
  assert.equal(pin.getAttribute('aria-pressed'), 'true');
  assert.equal(pin.getAttribute('aria-label'),
      'Unpin the folder "Tag gardening"');
});

test('a move at the top of the list goes past a folder; in a folder among ' +
    'its pages', async () => {
  const pfp = await openList(SAMPLE);
  const menuOf = (title) => rowsOf(pfp).find((row) => labelOf(row) === title)
      .querySelector('.pfp-row-menu-button');
  menuOf('Loose A').click();
  pfp.$$('.pfp-menu .pfp-menu-item')
      .find((item) => item.textContent === 'Move down').click();
  await waitFor(() => labels(pfp)[0] === '[Art]');
  assert.deepEqual(labels(pfp),
      ['[Art]', 'Loose A', 'Loose B', 'Loose C', '[Tag gardening]']);
  folderRow(pfp, 'Art').querySelector('.pfp-folder-link').click();
  await waitFor(() => labels(pfp)[0] === 'Artist one');
  menuOf('Artist one').click();
  const items = pfp.$$('.pfp-menu .pfp-menu-item');
  assert.equal(items.find((item) => item.textContent === 'Move up').disabled,
      true);
  items.find((item) => item.textContent === 'Move down').click();
  await waitFor(() => labels(pfp)[0] === 'Topic nine');
  const stored = await storedRecords(pfp);
  const page = (title) => stored.find((r) => r.title === title);
  assert.ok(page('Artist one').sortOrder > page('Topic nine').sortOrder);
  assert.equal(page('Artist one').folderId, 'f-art', 'still in it');
});

test('a filter with a chip on, or in a folder, lists no folders (final ' +
    'review FR10)', async () => {
  const pfp = await openList(SAMPLE);
  // Every address holds a t.
  type(pfp, pfp.$('.pfp-filter'), 't');
  assert.deepEqual(labels(pfp).filter((label) => label.startsWith('[')),
      ['[Art]', '[Tag gardening]']);
  assert.equal(countLine(pfp), '2 folders, 6 saved pages, in all folders');
  toggle(pfp, pfp.$('#pfp-unfiled-only'));
  assert.deepEqual(labels(pfp), ['Loose A', 'Loose B', 'Loose C']);
  assert.equal(countLine(pfp), '3 of 6 saved pages, in no folder');
  toggle(pfp, pfp.$('#pfp-unfiled-only'));
  // The folders found keep the order picked.
  const sort = pfp.$('#pfp-sort');
  sort.value = 'title';
  sort.dispatchEvent(new pfp.window.Event('change', {bubbles: true}));
  pfp.$('.pfp-sort-dir').click();
  assert.deepEqual(labels(pfp).slice(0, 2), ['[Tag gardening]', '[Art]']);
  folderRow(pfp, 'Art').querySelector('.pfp-folder-link').click();
  await waitFor(() => countLine(pfp) === '2 saved pages');
  type(pfp, pfp.$('.pfp-filter'), 't');
  assert.deepEqual(labels(pfp), ['Topic nine', 'Artist one']);
});

test('Unfiled goes off with the last folder (final review FR26)',
    async () => {
      const pfp = await openList(SAMPLE);
      toggle(pfp, pfp.$('#pfp-unfiled-only'));
      assert.deepEqual(labels(pfp), ['Loose A', 'Loose B', 'Loose C']);
      await pfp.probe('removeFolder')(1, 'f-art');
      await pfp.probe('removeFolder')(1, 'f-tags');
      pfp.probe('notifyPagesChanged')();
      await waitFor(() => pfp.$('.pfp-chip-toggle.pfp-unfiled-only').hidden);
      assert.equal(pfp.$('#pfp-unfiled-only').checked, false);
      assert.deepEqual(labels(pfp), ['Loose A', 'Loose B', 'Loose C']);
      assert.equal(countLine(pfp), '3 saved pages',
          'the rest went with their folders');
    });

test('New inside a folder offers to save there (final review FR7)',
    async () => {
      const newIn = async (pfp) => {
        pfp.$$('.pfp-subnav-action')
            .find((button) => button.textContent === 'New page').click();
        await waitFor(() => pfp.$('#pfp-dialog select[name=folder]'));
        return pfp.$('#pfp-dialog select[name=folder]');
      };
      const top = await openList(SAMPLE);
      assert.equal((await newIn(top)).value, '');

      const pfp = await openList(SAMPLE, `${LIST_URL}?folder=f-tags`);
      await waitFor(() => labels(pfp)[0] === 'Tag wiki');
      const select = await newIn(pfp);
      assert.equal(select.selectedOptions[0].textContent, 'Tag gardening');
      const form = pfp.$('#pfp-dialog form');
      type(pfp, form.querySelector('input[name=url]'), `${SITE}/pools/7`);
      type(pfp, form.querySelector('input[name=title]'), 'Pool seven');
      const save = form.querySelector('button[type=submit]');
      await waitFor(() => !save.disabled);
      save.click();
      await waitFor(() => labels(pfp).includes('Pool seven'));
      assert.equal(pfp.$('#pfp-toast .pfp-toast-text').textContent,
          'Saved to Favorite Pages, in "Tag gardening".');
      const stored = await storedRecords(pfp);
      assert.equal(stored.find((r) => r.title === 'Pool seven').folderId,
          'f-tags');
    });
