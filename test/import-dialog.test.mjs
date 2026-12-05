import {test} from 'node:test';
import assert from 'node:assert/strict';
import {
  loadScript, danbooruBody, NOT_FOUND, LIST_URL, seededDatabase, pageReady,
  waitFor, press, jsonResponse, storedRecords, plain, BASE_TIME,
} from './harness.mjs';

const SAVED = [
  {url: '/posts?tags=cat', title: 'Cats', updatedAt: BASE_TIME},
  {url: '/wiki_pages/help:home', title: 'Help home',
    updatedAt: BASE_TIME},
];

/**
 * An export file's text.
 * @param {!Array<!Object>} pages Entries; Add mode needs url, title, memo.
 * @param {!Object=} head Fields that replace the file's own.
 * @return {string}
 */
function exportText(pages, head = {}) {
  return JSON.stringify({
    schema_version: 1,
    exported_at: new Date(BASE_TIME).toISOString(),
    user_id: 1,
    user_name: 'tester',
    kind: 'sync',
    pages,
    ...head,
  });
}

/**
 * A Sync entry as an export holds it.
 * @param {string} id
 * @param {string} url
 * @param {!Object=} more
 * @return {!Object}
 */
const syncEntry = (id, url, more = {}) => ({
  id, url, title: `Entry ${id}`, memo: '', sortOrder: 5000, pinned: false,
  createdAt: BASE_TIME, updatedAt: BASE_TIME + 1000, deletedAt: null,
  ...more,
});

/**
 * Loads the list page with the pages seeded.
 * @param {!Array<!Object>=} fields Records to seed.
 * @return {!Promise<!Object>} The loaded page, list drawn.
 */
async function openList(fields = SAVED) {
  const pfp = loadScript({
    url: LIST_URL,
    title: 'Page not found | Danbooru',
    body: danbooruBody(NOT_FOUND),
    indexedDB: await seededDatabase(fields),
    fetch: async () => jsonResponse([]),
  });
  await pageReady(pfp);
  await waitFor(() => pfp.$('.pfp-list') !== null);
  return pfp;
}

/**
 * Opens the Import dialog from the subnav button.
 * @param {!Array<!Object>=} fields Records to seed.
 * @return {!Promise<!Object>}
 */
async function openImport(fields = SAVED) {
  const pfp = await openList(fields);
  pfp.$$('.pfp-subnav-action')
      .find((each) => each.textContent === 'Import').click();
  await waitFor(() => pfp.$('#pfp-dialog') !== null);
  return pfp;
}

/**
 * Types text into the paste box and waits for the preview to settle.
 * @param {!Object} pfp
 * @param {string} text
 * @param {function(): boolean} until What shows when it has been read.
 * @return {!Promise<void>}
 */
async function paste(pfp, text, until) {
  const box = pfp.$('textarea[name="paste"]');
  box.value = text;
  box.dispatchEvent(new pfp.window.Event('input', {bubbles: true}));
  await waitFor(until);
}

const apply = (pfp) => pfp.$$('#pfp-dialog button')
    .find((each) => each.textContent === 'Apply');
const preview = (pfp) => pfp.$('.pfp-import-preview').textContent;
const counts = (pfp) => pfp.$('.pfp-import-counts').textContent;
const error = (pfp) => pfp.$('.pfp-form-error');
const previewed = (pfp) => () => pfp.$('.pfp-import-counts') !== null;
const failed = (pfp) => () => !pfp.$('.pfp-form-error').hidden;

/**
 * A File of the given text.
 * @param {!Object} pfp
 * @param {string} text
 * @param {string=} name
 * @return {!File}
 */
const makeFile = (pfp, text, name = 'export.json') =>
  new pfp.window.File([text], name, {type: 'application/json'});

/**
 * A drop on the window carrying files, like a browser's.
 * @param {!Object} pfp
 * @param {!Array<!File>} files
 */
function drop(pfp, files) {
  const event = new pfp.window.Event('drop', {
    bubbles: true, cancelable: true,
  });
  Object.defineProperty(event, 'dataTransfer', {
    value: {types: ['Files'], files},
  });
  pfp.window.dispatchEvent(event);
}

test('pasted Sync text of the same account says it merges, and Apply ' +
    'stores it', async () => {
  const pfp = await openImport();
  const text = exportText([
    syncEntry('aaaaaaaa-0001', '/posts?tags=dog'),
    syncEntry('seed-0000', '/posts?tags=cat', {
      title: 'Cats, renamed', sortOrder: 0, updatedAt: BASE_TIME + 5000,
    }),
  ]);
  await paste(pfp, text, previewed(pfp));
  assert.match(preview(pfp), /a Backup of this account/);
  assert.match(preview(pfp), /merged into this list/);
  assert.match(counts(pfp), /1 new · 1 updated/);
  assert.equal(apply(pfp).disabled, false);
  // Nothing is stored before Apply.
  const before = await storedRecords(pfp);
  assert.deepEqual(before.map((record) => record.title),
      ['Cats', 'Help home']);

  apply(pfp).click();
  await waitFor(() => pfp.$('#pfp-dialog') === null);
  const after = await storedRecords(pfp);
  assert.deepEqual(after.map((record) => record.title).sort(),
      ['Cats, renamed', 'Entry aaaaaaaa-0001', 'Help home']);
  assert.match(pfp.$('#pfp-toast').textContent,
      /Imported: 1 new, 1 updated, 0 removed\./);
  await waitFor(() => pfp.$$('.pfp-col-title a').length === 3);
});

test('a Sync preview lists every page it adds, changes and removes',
    async () => {
      // Anyone can write a file naming this account: what it does is
      // shown page by page (final review R12).
      const pfp = await openImport();
      const added = Array.from({length: 22}, (_, i) => syncEntry(
          `aaaaaaaa-${String(i).padStart(4, '0')}`, `/pools/${i + 1}`,
          {title: `Pool ${i + 1}`}));
      const text = exportText([
        ...added,
        // Moved, renamed, pinned and given a memo at once.
        syncEntry('seed-0000', '/posts?tags=kitten', {
          title: 'Kittens', memo: 'small', pinned: true, sortOrder: 0,
          updatedAt: BASE_TIME + 5000,
        }),
        syncEntry('seed-0001', '/wiki_pages/help:home', {
          title: 'Help home', sortOrder: 1000, deletedAt: BASE_TIME + 9000,
          updatedAt: BASE_TIME + 9000,
        }),
      ]);
      await paste(pfp, text, previewed(pfp));
      assert.match(preview(pfp),
          /It adds 22 saved pages:.*It changes 1 saved page:.*It removes 1 saved page:/s);
      const lists = pfp.$$('.pfp-import-changes').map((list) =>
        [...list.children].map((item) => [...item.children]
            .map((line) => line.textContent)));
      assert.equal(lists.length, 3);
      assert.deepEqual(lists[0].slice(0, 2),
          [['Pool 1', '/pools/1'], ['Pool 2', '/pools/2']]);
      assert.equal(lists[0].length, 21, 'twenty, then a button for the rest');
      // The rest can be seen too: a page past the twentieth could be one
      // sent somewhere else (pre-release check P1).
      const more = pfp.$('.pfp-import-changes .pfp-import-more button');
      assert.equal(more.textContent, 'Show 2 more (2 not shown)');
      more.focus();
      more.click();
      const all = [...pfp.$$('.pfp-import-changes')[0].children]
          .map((item) => item.firstChild.textContent);
      assert.equal(all.length, 22);
      assert.deepEqual(all.slice(-2), ['Pool 21', 'Pool 22']);
      assert.equal(pfp.$('.pfp-import-more'), null);
      assert.deepEqual(lists[1], [['Cats → Kittens',
        '/posts?tags=cat → /posts?tags=kitten · memo, pin']]);
      assert.deepEqual(lists[2], [['Help home', '/wiki_pages/help:home']]);
      const removing = [...pfp.$$('.pfp-import-preview p')]
          .find((line) => line.textContent === 'It removes 1 saved page:');
      assert.equal(removing.className, 'pfp-import-warning');
      assert.equal((await storedRecords(pfp)).length, 2);
    });

test('a Sync preview names the folders it adds, renames and removes, and ' +
    'Apply stores them', async () => {
  const pfp = await openImport();
  const create = pfp.probe('createFolder');
  const art = plain(await create(1, 'Art'));
  const gone = plain(await create(1, 'Old'));
  const later = Date.now() + 1;
  const folder = (fields) => ({sortOrder: 0, pinned: false,
    createdAt: BASE_TIME, updatedAt: later, deletedAt: null, ...fields});
  const text = exportText([
    syncEntry('seed-0000', '/posts?tags=cat', {title: 'Cats', sortOrder: 0,
      updatedAt: later, folderId: 'folder-new-1', folderAt: later}),
  ], {folders: [
    folder({id: art.id, name: 'Artists', createdAt: art.createdAt}),
    folder({id: 'folder-new-1', name: 'New'}),
    folder({id: gone.id, name: '', createdAt: gone.createdAt,
      deletedAt: later}),
  ]});
  await paste(pfp, text, previewed(pfp));
  assert.match(preview(pfp), new RegExp('It changes 1 saved page:.*' +
      'It adds 1 folder:.*It renames 1 folder:.*It removes 1 folder:', 's'));
  assert.match(counts(pfp), /1 updated .* 3 folders/);
  const lists = pfp.$$('.pfp-import-changes').map((list) =>
    [...list.children].map((item) => [...item.children]
        .map((line) => line.textContent)));
  assert.deepEqual(lists.slice(1), [[['New']], [['Art \u2192 Artists']],
    [['Old']]]);
  assert.match(lists[0][0][1],
      / \u00b7 folder: no folder \u2192 New$/);
  apply(pfp).click();
  await waitFor(() => pfp.$('#pfp-dialog') === null);
  const names = plain(await pfp.probe('listFolders')(1))
      .map((each) => each.name).sort();
  assert.deepEqual(names, ['Artists', 'New']);
  const [cats] = (await storedRecords(pfp))
      .filter((record) => record.url.endsWith('cat'));
  assert.equal(cats.folderId, 'folder-new-1');
});

test('a Sync preview that only moves a folder can be applied, and a ' +
    'merge by name shows as one', async () => {
  const pfp = await openImport();
  const create = pfp.probe('createFolder');
  const art = plain(await create(1, 'Art'));
  const old = plain(await create(1, 'Old'));
  const later = Date.now() + 1;
  const folder = (fields) => ({sortOrder: 0, pinned: false,
    createdAt: BASE_TIME, updatedAt: later, deletedAt: null, ...fields});
  // Moved and pinned elsewhere; and an "OLD" made before this one.
  const text = exportText([], {folders: [
    folder({...art, userId: undefined, sortOrder: art.sortOrder - 5000,
      pinned: true}),
    folder({id: 'folder-old-2', name: 'OLD', createdAt: 1}),
  ]});
  await paste(pfp, text, previewed(pfp));
  assert.match(preview(pfp), new RegExp('It adds 1 folder:.*' +
      'It merges 1 folder:.*It moves 1 folder:', 's'));
  assert.doesNotMatch(preview(pfp), /It removes/);
  assert.match(counts(pfp), /3 folders/);
  const lists = pfp.$$('.pfp-import-changes').map((list) =>
    [...list.children].map((item) => item.textContent));
  assert.deepEqual(lists, [['OLD'], ['Old \u2192 OLD'], ['Art']]);
  assert.equal(apply(pfp).disabled, false);
  apply(pfp).click();
  await waitFor(() => pfp.$('#pfp-dialog') === null);
  assert.match(pfp.$('#pfp-toast').textContent,
      /^Imported: \d+ new, \d+ updated, \d+ removed, 3 folders changed\./);
  const live = plain(await pfp.probe('listFolders')(1));
  assert.deepEqual(live.map((each) => each.name).sort(), ['Art', 'OLD']);
  assert.equal(live.find((each) => each.id === art.id).pinned, true);
  const merged = plain(await pfp.probe('listAllFolders')(1))
      .find((each) => each.id === old.id);
  assert.equal(merged.mergedInto, 'folder-old-2');
});

test('a Sync that would pass the 1,000 folders cannot be applied', async () => {
  const pfp = await openImport();
  await pfp.probe('createFolder')(1, 'Mine');
  const folders = Array.from({length: 1000}, (_, i) => ({
    id: `folder-many-${i}`, name: `Many ${i}`, sortOrder: i, pinned: false,
    createdAt: BASE_TIME, updatedAt: BASE_TIME, deletedAt: null}));
  await paste(pfp, exportText([], {folders}), previewed(pfp));
  assert.match(preview(pfp),
      /This would make 1,001 folders, over the limit of 1,000/);
  assert.equal(apply(pfp).disabled, true);
  // Applied all the same (another tab, a sync), it is refused whole.
  const user = {id: 1, name: 'tester'};
  const parsed = pfp.probe('parseImport')(exportText([], {folders}), user,
      Date.now());
  const error = await pfp.probe('applyImport')(user, parsed,
      {includeMemos: true, skip: new Set()}).then(() => null,
      (err) => err.message);
  assert.equal(error, 'folders full');
  assert.equal(plain(await pfp.probe('listFolders')(1)).length, 1);
});

test('folder removals: a file holds at most 10,000 folder records, the ' +
    'removals of folders never here are counted, and past 9,000 removals ' +
    'the oldest go (final review FR2, review of FR2)', async () => {
  const pfp = await openImport();
  const user = {id: 1, name: 'tester'};
  const removal = (i, at = BASE_TIME + 5) => ({id: `folder-gone-${i}`,
    name: '', sortOrder: 0, pinned: false, createdAt: BASE_TIME,
    updatedAt: at, deletedAt: at});
  const many = Array.from({length: 10001}, (_, i) => removal(i));
  const flood = pfp.probe('parseImport')(exportText([], {folders: many}),
      user, Date.now());
  assert.equal(flood.ok, false);
  assert.match(flood.error, /more than 10,000 folder records/);

  await paste(pfp, exportText([], {folders: many.slice(0, 300)}),
      previewed(pfp));
  assert.match(preview(pfp),
      /It keeps the removal of 300 folders this browser never had/);

  // Removals kept here and the file's together pass 9,000: the newest
  // stay, wherever they come from.
  const requestToPromise = pfp.probe('requestToPromise');
  await pfp.probe('withStore')('folders', 'readwrite', async (store) => {
    for (let i = 0; i < 500; i++) {
      await requestToPromise(store.put(
          {...removal(`here-${i}`, BASE_TIME + 9), userId: 1}));
    }
  });
  const file = many.slice(0, 9600).map((each, i) =>
    i < 1100 ? each : {...each, updatedAt: BASE_TIME + 7,
      deletedAt: BASE_TIME + 7});
  const text = exportText([], {folders: file});
  pfp.$('textarea[name="paste"]').value = '';
  await paste(pfp, text, () => /8,500 folders/.test(preview(pfp)));
  assert.match(preview(pfp),
      /It keeps the removal of 8,500 folders this browser never had/);
  assert.equal(pfp.$('.pfp-import-warning').hidden, true, 'no limit passed');
  const parsed = pfp.probe('parseImport')(text, user, Date.now());
  await pfp.probe('applyImport')(user, parsed,
      {includeMemos: true, skip: new Set()});
  const ids = () => pfp.probe('listAllFolders')(1).then((all) =>
    new Set(plain(all).map((each) => each.id)));
  let kept = await ids();
  assert.equal(kept.size, 9000);
  assert.ok(kept.has('folder-gone-here-0'), 'the newer ones here stay');
  assert.ok(!kept.has('folder-gone-0'), 'the oldest of the file go');
  assert.ok(kept.has('folder-gone-1100'));

  // A folder made, then removed: still 9,000 removals, the new one among
  // them, and the account's own Backup reads.
  const made = plain(await pfp.probe('createFolder')(1, 'New one'));
  await pfp.probe('removeFolder')(1, made.id);
  kept = await ids();
  assert.equal(kept.size, 9000);
  assert.ok(kept.has(made.id));
  const all = await pfp.probe('listAllFolders')(1);
  const records = await pfp.probe('listAllRecords')(1);
  const own = pfp.probe('exportData')(user, records,
      {kind: 'sync', includeMemos: true}, all);
  const back = pfp.probe('parseImport')(JSON.stringify(own), user,
      Date.now());
  assert.equal(back.ok, true, back.error);
  // The file again: the same ones are let go, nothing to write.
  const again = pfp.probe('parseImport')(text, user, Date.now());
  const counts = plain(await pfp.probe('applyImport')(user, again,
      {includeMemos: true, skip: new Set()}));
  assert.equal(counts.folders, undefined);
  assert.equal((await ids()).size, 9000);
});

test('one id is never both a page and a folder: the file\'s folder under ' +
    'a page\'s id is left out, a page under a folder\'s id takes a new ' +
    'one, and the counts leave out what was not written (final review ' +
    'FR13, FR18)', async () => {
  const pfp = await openImport();
  const user = {id: 1, name: 'tester'};
  const mine = plain(await pfp.probe('createFolder')(1, 'Mine'));
  const [cats] = (await storedRecords(pfp))
      .filter((record) => record.url.endsWith('cat'));
  const later = Date.now() + 1;
  const folder = (fields) => ({sortOrder: 0, pinned: false,
    createdAt: BASE_TIME, updatedAt: later, deletedAt: null, ...fields});
  // In one file: a folder under one of the file's page ids.
  const same = pfp.probe('parseImport')(exportText([
    syncEntry('aaaaaaaa-0001', '/pools/1'),
  ], {folders: [folder({id: 'aaaaaaaa-0001', name: 'Twin'})]}), user,
  Date.now());
  assert.equal(plain(same.folders).length, 0);
  assert.equal(same.invalid.folderDuplicate, 1);

  // Against what is stored: a folder under a page's id here, a page
  // under a folder's id here.
  const text = exportText([
    syncEntry(mine.id, '/pools/7', {updatedAt: later}),
  ], {folders: [
    folder({id: cats.id, name: 'Twin'}),
    folder({id: 'folder-fine-1', name: 'Fine'}),
  ]});
  // The preview counts and lists what Apply writes (review of FR18).
  await paste(pfp, text, previewed(pfp));
  assert.match(counts(pfp), /1 folder/);
  assert.match(preview(pfp), /It adds 1 folder:/);
  assert.doesNotMatch(preview(pfp), /Twin/);
  const parsed = pfp.probe('parseImport')(text, user, Date.now());
  const counted = plain(await pfp.probe('applyImport')(user, parsed,
      {includeMemos: true, skip: new Set()}));
  assert.equal(counted.folders, 1, 'Twin is not counted');
  const folders = plain(await pfp.probe('listAllFolders')(1));
  assert.deepEqual(folders.map((each) => each.name).sort(), ['Fine', 'Mine']);
  const records = await storedRecords(pfp);
  const pool = records.find((record) => record.url.endsWith('/pools/7'));
  assert.notEqual(pool.id, mine.id);
  assert.ok(records.find((record) => record.id === cats.id));
});

test('a long Sync preview shows its pages 200 at a time after the first ' +
    'twenty, the button keeping the focus (P1)', async () => {
  const pfp = await openImport();
  const added = Array.from({length: 450}, (_, i) => syncEntry(
      `aaaaaaaa-${String(i).padStart(4, '0')}`, `/pools/${i + 1}`,
      {title: `Pool ${i + 1}`}));
  await paste(pfp, exportText(added), previewed(pfp));
  const items = () => pfp.$$('.pfp-import-changes li:not(.pfp-import-more)');
  const more = () => pfp.$('.pfp-import-changes .pfp-import-more button');
  assert.equal(items().length, 20);
  assert.equal(more().textContent, 'Show 200 more (430 not shown)');
  more().focus();
  more().click();
  assert.equal(items().length, 220);
  assert.equal(pfp.document.activeElement, more(), 'still on the button');
  assert.equal(more().textContent, 'Show 200 more (230 not shown)');
  more().click();
  more().click();
  assert.equal(items().length, 450);
  assert.equal(more(), null);
  assert.equal(items()[449].textContent, 'Pool 450/pools/450');
});

test('another account\'s export is Add mode: tick boxes, saved pages ' +
    'counted, unticked pages stay out', async () => {
  const pfp = await openImport();
  const text = exportText([
    {url: '/posts?tags=cat', title: 'Cats again'},
    {url: '/posts?tags=dog', title: 'Dogs'},
    {url: '/posts?tags=fox', title: 'Foxes'},
  ], {user_id: 2, user_name: 'noa'});
  await paste(pfp, text, previewed(pfp));
  assert.match(preview(pfp), /From @noa: pages to add to your list\./);
  assert.equal(pfp.$('.pfp-import-into').textContent,
      'Into a new folder, Imported');
  assert.ok(pfp.$('.pfp-import-into .pfp-icon-folder'));
  assert.match(counts(pfp), /2 to add · 1 already saved/);
  const ticks = pfp.$$('.pfp-import-list input[type="checkbox"]');
  assert.deepEqual(ticks.map((tick) => tick.checked), [false, true, true]);
  assert.deepEqual(ticks.map((tick) => tick.disabled), [true, false, false]);
  assert.match(pfp.$$('.pfp-import-item-url')[0].textContent, /saved$/);

  ticks[2].click();
  assert.match(counts(pfp), /1 to add · 1 already saved/);
  apply(pfp).click();
  await waitFor(() => pfp.$('#pfp-dialog') === null);
  const titles = (await storedRecords(pfp)).map((record) => record.title);
  assert.equal(titles.length, 3);
  assert.ok(titles.includes('Dogs'));
  assert.ok(!titles.includes('Foxes'));
  assert.ok(!titles.includes('Cats again'));
  // The toast follows the folder read again after Apply.
  await waitFor(() => pfp.$('#pfp-toast'));
  assert.match(pfp.$('#pfp-toast').textContent,
      /^Added 1 saved page to "Imported"\./);
  // Into a folder named Imported, made for it (F-7, F-14).
  const folders = plain(await pfp.probe('listAllFolders')(1));
  assert.deepEqual(folders.map((folder) => folder.name), ['Imported']);
  const dogs = (await storedRecords(pfp))
      .find((record) => record.title === 'Dogs');
  assert.equal(dogs.folderId, folders[0].id);
  await waitFor(() => pfp.$('.pfp-folder-row'));
  assert.match(pfp.$('.pfp-folder-row').textContent, /Imported/);
});

test('an Add goes into the folder named Imported, letter case aside, at ' +
    'its top; a page removed here comes back into it', async () => {
  const pfp = await openList([
    ...SAVED,
    {url: '/pools/7', title: 'Removed', sortOrder: 500, deletedAt: 1},
  ]);
  const folder = await pfp.probe('createFolder')(1, 'imported');
  await pfp.probe('savePage')(1,
      {url: 'https://danbooru.donmai.us/pools/8', title: 'Kept in it',
        folderId: folder.id});
  await pfp.probe('createFolder')(1, 'Other');
  pfp.$$('.pfp-subnav-action')
      .find((each) => each.textContent === 'Import').click();
  await waitFor(() => pfp.$('#pfp-dialog') !== null);
  await paste(pfp, exportText([
    {url: '/pools/9', title: 'Nine'},
    {url: '/pools/7', title: 'Seven'},
  ], {user_id: 2, user_name: 'noa'}), previewed(pfp));
  assert.equal(pfp.$('.pfp-import-into').textContent,
      'Into the folder imported');
  apply(pfp).click();
  await waitFor(() => pfp.$('#pfp-dialog') === null);
  // The toast follows the folder read again after Apply.
  await waitFor(() => pfp.$('#pfp-toast'));
  assert.match(pfp.$('#pfp-toast').textContent,
      /^Added 2 saved pages to "imported"\./);
  const folders = plain(await pfp.probe('listAllFolders')(1));
  assert.deepEqual(folders.map((each) => each.name).sort(),
      ['Other', 'imported'], 'no second folder');
  const stored = await storedRecords(pfp);
  const inIt = stored
      .filter((record) => record.folderId === folder.id && !record.deletedAt)
      .sort((a, b) => a.sortOrder - b.sortOrder)
      .map((record) => record.title);
  assert.deepEqual(inIt, ['Nine', 'Seven', 'Kept in it'],
      'a block at the top of the folder, in the file\'s order');
  const seven = stored.find((record) => record.url.endsWith('/pools/7'));
  assert.equal(seven.deletedAt, null);
  assert.equal(seven.folderAt, seven.updatedAt);
});

test('an Add that adds nothing makes no folder', async () => {
  const pfp = await openImport();
  const text = exportText([
    {url: '/posts?tags=cat', title: 'Cats again'},
    {url: '/posts?tags=dog', title: 'Dogs'},
  ], {user_id: 2, user_name: 'noa'});
  await paste(pfp, text, previewed(pfp));
  pfp.$$('.pfp-import-list input[type="checkbox"]')[1].click();
  assert.match(counts(pfp), /0 to add · 1 already saved/);
  assert.equal(apply(pfp).disabled, true);
  const me = {id: 1, name: 'me'};
  const parsed = pfp.probe('parseImport')(text, me);
  assert.deepEqual(plain(await pfp.probe('applyImport')(me, parsed,
      {includeMemos: false,
        skip: new Set(['https://danbooru.donmai.us/posts?tags=dog'])})),
  {added: 0, already: 1});
  assert.deepEqual(plain(await pfp.probe('listAllFolders')(1)), []);
});

test('an Add that needs a new folder at the 1,000 folders cannot be ' +
    'applied', async () => {
  const pfp = await openImport();
  const folders = Array.from({length: 1000}, (_, i) => ({
    id: `folder-many-${i}`, name: `Many ${i}`, sortOrder: i, pinned: false,
    createdAt: BASE_TIME, updatedAt: BASE_TIME, deletedAt: null}));
  const user = {id: 1, name: 'tester'};
  await pfp.probe('applyImport')(user, pfp.probe('parseImport')(
      exportText([], {folders}), user, Date.now()),
  {includeMemos: true, skip: new Set()});
  // The window read the folders as it opened: open it again.
  pfp.$$('#pfp-dialog button').find((each) => each.textContent ===
    'Cancel').click();
  await waitFor(() => pfp.$('#pfp-dialog') === null);
  pfp.$$('.pfp-subnav-action')
      .find((each) => each.textContent === 'Import').click();
  await waitFor(() => pfp.$('#pfp-dialog') !== null);
  const text = exportText([{url: '/posts?tags=dog', title: 'Dogs'}],
      {user_id: 2, user_name: 'noa'});
  await paste(pfp, text, previewed(pfp));
  assert.match(preview(pfp), /The pages go into a new folder, Imported, but you have 1,000 folders, the limit\./);
  assert.equal(apply(pfp).disabled, true);
  // Applied all the same, nothing is written.
  const error = await pfp.probe('applyImport')(user,
      pfp.probe('parseImport')(text, user),
      {includeMemos: true, skip: new Set()}).then(() => null,
      (err) => err.message);
  assert.equal(error, 'folders full');
  assert.equal((await storedRecords(pfp)).length, SAVED.length);
});

test('a long Add preview draws its ticks 200 at a time', async () => {
  // Final review R40: 10,000 ticks at once took 0.8 s, 4 s on a phone.
  const pfp = await openImport();
  const pages = Array.from({length: 450}, (_, i) =>
    ({url: '/posts?tags=t' + i, title: 'Page ' + i}));
  await paste(pfp, exportText(pages, {user_id: 2, user_name: 'noa'}),
      previewed(pfp));
  const ticks = () => pfp.$$('.pfp-import-list input[type="checkbox"]');
  const more = () => pfp.$('.pfp-import-more button');
  assert.equal(ticks().length, 200);
  assert.equal(more().textContent, 'Show 200 more (250 not shown)');
  assert.match(counts(pfp), /450 to add/);
  more().click();
  assert.equal(ticks().length, 400);
  assert.equal(more().textContent, 'Show 50 more (50 not shown)');
  ticks()[399].click();
  more().click();
  assert.equal(ticks().length, 450);
  assert.equal(more(), null);
  assert.match(counts(pfp), /449 to add/);
  apply(pfp).click();
  await waitFor(() => pfp.$('#pfp-dialog') === null);
  const titles = (await storedRecords(pfp)).map((record) => record.title);
  assert.equal(titles.length, 2 + 449);
  assert.ok(!titles.includes('Page 399') && titles.includes('Page 449'));
});

test('Select none and Select all tick every page to add, drawn or not ' +
    '(R52)', async () => {
  const pfp = await openImport();
  const pages = Array.from({length: 250}, (_, i) =>
    ({url: '/posts?tags=t' + i, title: 'Page ' + i}));
  pages.push({url: '/posts?tags=cat', title: 'Cats again'});
  await paste(pfp, exportText(pages, {user_id: 2, user_name: 'noa'}),
      previewed(pfp));
  const ticks = () => pfp.$$('.pfp-import-list input[type="checkbox"]');
  const choice = (text) => pfp.$$('.pfp-import-select button')
      .find((button) => button.textContent === text);
  assert.equal(pfp.$('.pfp-import-select').textContent,
      'Select all · Select none');
  choice('Select none').click();
  assert.match(counts(pfp), /^0 to add · 1 already saved/);
  assert.ok(ticks().every((tick) => !tick.checked));
  assert.equal(apply(pfp).disabled, true);
  // The pages drawn later come unticked too.
  pfp.$('.pfp-import-more button').click();
  assert.equal(ticks().length, 251);
  assert.ok(ticks().every((tick) => !tick.checked));
  ticks()[249].click();
  assert.match(counts(pfp), /^1 to add/);
  choice('Select all').click();
  assert.match(counts(pfp), /^250 to add · 1 already saved/);
  assert.deepEqual(ticks().filter((tick) => !tick.checked).length, 1,
      'the saved page stays as it is');
});

test('a Share export of the same account is Add mode too', async () => {
  const pfp = await openImport();
  const text = exportText([{url: '/posts?tags=dog', title: 'Dogs'}],
      {kind: 'share'});
  await paste(pfp, text, previewed(pfp));
  assert.match(preview(pfp), /pages to add to your list/);
  assert.doesNotMatch(preview(pfp), /Sync/);
});

test('the memo option offers memos and leaves them out when unticked',
    async () => {
      const pfp = await openImport();
      const text = exportText([
        {url: '/posts?tags=dog', title: 'Dogs', memo: 'good dogs'},
      ], {user_id: 2, user_name: 'noa', kind: 'share'});
      await paste(pfp, text, previewed(pfp));
      const box = pfp.$('input[name="memos"]');
      assert.equal(box.checked, true);
      box.click();
      apply(pfp).click();
      await waitFor(() => pfp.$('#pfp-dialog') === null);
      const dogs = (await storedRecords(pfp))
          .find((record) => record.title === 'Dogs');
      assert.equal(dogs.memo, '');
    });

test('memos are kept when the option stays ticked', async () => {
  const pfp = await openImport();
  const text = exportText([
    {url: '/posts?tags=dog', title: 'Dogs', memo: 'good dogs'},
  ], {user_id: 2, user_name: 'noa'});
  await paste(pfp, text, previewed(pfp));
  apply(pfp).click();
  await waitFor(() => pfp.$('#pfp-dialog') === null);
  const dogs = (await storedRecords(pfp))
      .find((record) => record.title === 'Dogs');
  assert.equal(dogs.memo, 'good dogs');
});

test('text that is not JSON gives an error and no Apply', async () => {
  const pfp = await openImport();
  await paste(pfp, 'this is not json', failed(pfp));
  assert.equal(error(pfp).textContent,
      'This is not a Favorite Pages export.');
  assert.equal(apply(pfp).disabled, true);
});

test('a wrong schema version gives the same error', async () => {
  const pfp = await openImport();
  await paste(pfp, exportText([], {schema_version: 2}), failed(pfp));
  assert.equal(error(pfp).textContent,
      'This is not a Favorite Pages export.');
  assert.equal(apply(pfp).disabled, true);
});

test('an export with nothing to change leaves Apply off', async () => {
  const pfp = await openImport();
  await paste(pfp, exportText([]), previewed(pfp));
  assert.equal(apply(pfp).disabled, true);
});

test('clearing the box after an error clears the error', async () => {
  const pfp = await openImport();
  await paste(pfp, 'nope', failed(pfp));
  await paste(pfp, '', () => error(pfp).hidden);
  assert.equal(apply(pfp).disabled, true);
});

test('a file over 20 MB of text is refused before it is read', async () => {
  const pfp = await openImport();
  let read = false;
  const file = makeFile(pfp, '{}', 'huge.json');
  // 20 MiB of characters is at most three times as many bytes.
  Object.defineProperty(file, 'size', {value: 3 * 20 * 1024 * 1024 + 1});
  file.text = () => {
    read = true;
    return Promise.resolve('{}');
  };
  const input = pfp.$('input[type="file"]');
  Object.defineProperty(input, 'files', {value: [file]});
  input.dispatchEvent(new pfp.window.Event('change', {bubbles: true}));
  await waitFor(failed(pfp));
  assert.equal(error(pfp).textContent,
      'This file is too large (over 20 MB).');
  assert.equal(read, false);
  assert.equal(apply(pfp).disabled, true);
});

test('a file over 20 MB in bytes but not in characters is read', async () => {
  // A list in Hangul or kana takes up to three bytes a character: an
  // account's own Backup under the limit could be 47 MB (worst-case
  // check, 2026-12-05).
  const pfp = await openImport();
  const file = makeFile(pfp, exportText([{url: '/posts?tags=dog',
    title: '개 사진'}], {user_id: 2}), 'big.json');
  Object.defineProperty(file, 'size', {value: 47 * 1024 * 1024});
  const input = pfp.$('input[type="file"]');
  Object.defineProperty(input, 'files', {value: [file]});
  input.dispatchEvent(new pfp.window.Event('change', {bubbles: true}));
  await waitFor(() => pfp.$('.pfp-import-counts')?.textContent);
  assert.equal(error(pfp).hidden, true);
  assert.equal(apply(pfp).disabled, false);
});

test('entries left out are reported with their reasons', async () => {
  const pfp = await openImport();
  const text = exportText([
    {url: '/posts?tags=dog', title: 'Dogs'},
    {url: '/posts?tags=dog', title: 'Dogs twice'},
    {url: 'https://example.com/x', title: 'Elsewhere'},
    {title: 'No URL at all'},
    {url: '/login', title: 'Login'},
  ], {user_id: 2});
  await paste(pfp, text, previewed(pfp));
  const line = counts(pfp);
  assert.match(line, /^1 to add · 0 already saved · 4 left out \(/);
  assert.match(line, /duplicates: 1/);
  assert.match(line, /other sites: 1/);
  assert.match(line, /malformed: 1/);
  assert.match(line, /login pages: 1/);
});

test('choosing a file through the file input previews it', async () => {
  const pfp = await openImport();
  const text = exportText([{url: '/posts?tags=dog', title: 'Dogs'}],
      {user_id: 2, user_name: 'noa'});
  const input = pfp.$('input[type="file"]');
  Object.defineProperty(input, 'files',
      {value: [makeFile(pfp, text, 'noa.json')]});
  input.dispatchEvent(new pfp.window.Event('change', {bubbles: true}));
  await waitFor(previewed(pfp));
  assert.equal(pfp.$('.pfp-import-file').textContent, 'noa.json');
  assert.match(counts(pfp), /1 to add/);
  apply(pfp).click();
  await waitFor(() => pfp.$('#pfp-dialog') === null);
  assert.equal((await storedRecords(pfp)).length, 3);
});

test('dropping a file on the list page opens Import with it', async () => {
  const pfp = await openList();
  assert.equal(pfp.$('#pfp-dialog'), null);
  const text = exportText([{url: '/posts?tags=dog', title: 'Dogs'}],
      {user_id: 2, user_name: 'noa'});
  drop(pfp, [makeFile(pfp, text, 'dropped.json')]);
  await waitFor(previewed(pfp));
  assert.match(pfp.$('.pfp-dialog-heading').textContent, /Import/);
  assert.equal(pfp.$('.pfp-import-file').textContent, 'dropped.json');
  assert.match(counts(pfp), /1 to add/);
});

test('a drop without files does nothing', async () => {
  const pfp = await openList();
  const event = new pfp.window.Event('drop', {cancelable: true});
  Object.defineProperty(event, 'dataTransfer',
      {value: {types: ['text/plain'], files: []}});
  pfp.window.dispatchEvent(event);
  assert.equal(pfp.$('#pfp-dialog'), null);
  assert.equal(event.defaultPrevented, false);
});

test('a file dropped while Import is open replaces what it shows',
    async () => {
      const pfp = await openImport();
      const text = exportText([{url: '/posts?tags=dog', title: 'Dogs'}],
          {user_id: 2});
      drop(pfp, [makeFile(pfp, text, 'second.json')]);
      await waitFor(previewed(pfp));
      assert.equal(pfp.$$('.pfp-dialog').length, 1);
      assert.equal(pfp.$('.pfp-import-file').textContent, 'second.json');
      assert.match(counts(pfp), /1 to add/);
    });

test('a file dropped over another window asks to try again', async () => {
  const pfp = await openList();
  pfp.$$('.pfp-subnav-action')
      .find((each) => each.textContent === 'Export').click();
  await waitFor(() => pfp.$('#pfp-dialog') !== null);
  drop(pfp, [makeFile(pfp, exportText([]))]);
  assert.match(pfp.$('#pfp-toast').textContent, /Close the open window/);
  assert.match(pfp.$('.pfp-dialog-heading').textContent, /Export/);
});

test('the hotkey i opens Import', async () => {
  const pfp = await openList();
  press(pfp, 'KeyI', {target: pfp.document.body});
  await waitFor(() => pfp.$('#pfp-dialog') !== null);
  assert.match(pfp.$('.pfp-dialog-heading').textContent, /Import/);
});

test('a file with more than 10,000 saved pages is refused', async () => {
  const pfp = await openImport();
  const pages = Array.from({length: 10001}, (_, i) =>
    ({url: `/posts?tags=tag_${i}`, title: `Tag ${i}`}));
  await paste(pfp, exportText(pages, {user_id: 2}), failed(pfp));
  assert.equal(error(pfp).textContent,
      'This has more than 10,000 pages, the most Favorite Pages keeps.');
  assert.equal(apply(pfp).disabled, true);
  assert.equal((await storedRecords(pfp)).length, 2);
});

test('an add that would pass the 10,000 limit cannot be applied',
    async () => {
      const full = Array.from({length: 10000}, (_, i) =>
        ({url: `/posts?tags=full_${i}`, title: `Full ${i}`,
          updatedAt: BASE_TIME}));
      const pfp = await openImport(full);
      const text = exportText([{url: '/posts?tags=dog', title: 'Dogs'}],
          {user_id: 2});
      await paste(pfp, text, previewed(pfp));
      const warning = pfp.$('.pfp-import-warning');
      assert.equal(warning.hidden, false);
      assert.match(warning.textContent, /Only 0 more pages fit/);
      assert.equal(apply(pfp).disabled, true);
      assert.equal((await storedRecords(pfp)).length, 10000);
    });

test('HTML-looking text in a title stays text', async () => {
  const pfp = await openImport();
  const title = '<img src=x onerror="window.pwned = 1"><b>bold</b>';
  const text = exportText([
    {url: '/posts?tags=dog', title, memo: '<script>1</script>'},
  ], {user_id: 2, user_name: '<i>noa</i>'});
  await paste(pfp, text, previewed(pfp));
  assert.equal(pfp.$('.pfp-import-preview img'), null);
  assert.equal(pfp.$('.pfp-import-preview b'), null);
  assert.equal(pfp.$('.pfp-dialog i'), null);
  assert.ok(preview(pfp).includes(title));
  assert.ok(preview(pfp).includes('@<i>noa</i>'));
  assert.equal(pfp.window.pwned, undefined);
  apply(pfp).click();
  await waitFor(() => pfp.$('#pfp-dialog') === null);
  const stored = plain(await storedRecords(pfp))
      .find((record) => record.title === title);
  assert.ok(stored);
});

/** @return {!Array<!Array<!Array<string>>>} The preview's lists' lines. */
const changeLines = (pfp) => pfp.$$('.pfp-import-changes').map((list) =>
  [...list.children].map((item) => [...item.children]
      .map((line) => line.textContent)));

test('a Sync preview says which folder a page goes into, and what stays ' +
    'when a folder goes (final review FR21)', async () => {
  const pfp = await openImport();
  const old = plain(await pfp.probe('createFolder')(1, 'Old'));
  const help = (await storedRecords(pfp))
      .find((record) => record.url.endsWith('help:home'));
  await pfp.probe('movePages')(1, [help.id], old.id);
  const later = Date.now() + 1;
  const folder = (fields) => ({sortOrder: 0, pinned: false,
    createdAt: BASE_TIME, updatedAt: later, deletedAt: null, ...fields});
  // A name written right to left.
  const hebrew = 'שלום';
  await paste(pfp, exportText([
    syncEntry('aaaaaaaa-0001', '/pools/5', {title: 'Pool five',
      folderId: 'folder-new-1', folderAt: later}),
  ], {folders: [
    folder({id: 'folder-new-1', name: hebrew}),
    folder({id: old.id, name: '', createdAt: old.createdAt,
      deletedAt: later}),
  ]}), previewed(pfp));
  assert.deepEqual(changeLines(pfp), [
    [['Pool five', `/pools/5 · in ${hebrew}`]],
    [[hebrew]],
    [['Old', '1 saved page in it stays, in no folder']],
  ]);
  // A name from the file keeps to its own direction.
  assert.equal(pfp.$('.pfp-import-item-url bdi').textContent, hebrew);
});

test('a Sync preview lists the pages a folder\'s merge takes elsewhere ' +
    '(final review FR21)', async () => {
  const pfp = await openImport();
  const create = pfp.probe('createFolder');
  const was = plain(await create(1, 'Was'));
  const here = plain(await create(1, 'Here'));
  const cats = (await storedRecords(pfp))
      .find((record) => record.url.endsWith('cat'));
  await pfp.probe('movePages')(1, [cats.id], was.id);
  // Was merged into Here on this device; the file, newer, into There.
  const requestToPromise = pfp.probe('requestToPromise');
  const merged = {...was, name: '', deletedAt: Date.now(),
    updatedAt: Date.now(), mergedInto: here.id};
  await pfp.probe('withStore')('folders', 'readwrite', (store) =>
    requestToPromise(store.put(merged)));
  const later = Date.now() + 1;
  const folder = (fields) => ({sortOrder: 0, pinned: false,
    createdAt: BASE_TIME, updatedAt: later, deletedAt: null, ...fields});
  await paste(pfp, exportText([], {folders: [
    folder({id: 'folder-there-1', name: 'There'}),
    folder({id: was.id, name: '', createdAt: was.createdAt,
      deletedAt: later, mergedInto: 'folder-there-1'}),
  ]}), previewed(pfp));
  assert.match(preview(pfp), /It moves into another folder 1 saved page:/);
  assert.deepEqual(changeLines(pfp).at(-1), [['Cats', 'Here → There']]);
});

test('an Add preview names the folder only when it adds something ' +
    '(final review FR21)', async () => {
  const pfp = await openImport();
  await paste(pfp, exportText([
    {url: '/posts?tags=cat', title: 'Cats again'},
  ], {user_id: 2, user_name: 'noa'}), previewed(pfp));
  assert.match(counts(pfp), /0 to add · 1 already saved/);
  assert.equal(pfp.$('.pfp-import-into').hidden, true);
});

test('a Sync preview lists a page its folders\' records take from no ' +
    'folder into one (review of FR21)', async () => {
  const pfp = await openImport();
  const create = pfp.probe('createFolder');
  const was = plain(await create(1, 'Was'));
  const here = plain(await create(1, 'Here'));
  const cats = (await storedRecords(pfp))
      .find((record) => record.url.endsWith('cat'));
  await pfp.probe('movePages')(1, [cats.id], was.id);
  // Was removed here with no merge, so Cats reads as in no folder; the
  // file, newer, has it merged into Here.
  const requestToPromise = pfp.probe('requestToPromise');
  const removed = {...was, name: '', deletedAt: Date.now(),
    updatedAt: Date.now()};
  await pfp.probe('withStore')('folders', 'readwrite', (store) =>
    requestToPromise(store.put(removed)));
  const later = Date.now() + 1;
  await paste(pfp, exportText([], {folders: [
    {...here, userId: undefined},
    {id: was.id, name: '', sortOrder: 0, pinned: false,
      createdAt: was.createdAt, updatedAt: later, deletedAt: later,
      mergedInto: here.id},
  ]}), previewed(pfp));
  assert.match(preview(pfp), /It moves into another folder 1 saved page:/);
  assert.deepEqual(changeLines(pfp).at(-1), [['Cats', 'no folder → Here']]);
  assert.equal(apply(pfp).disabled, false);
});

test('a Sync preview says nothing of a page\'s folder when its new folder ' +
    'id reads as the same folder (review of FR21)', async () => {
  const pfp = await openImport();
  const art = plain(await pfp.probe('createFolder')(1, 'Art'));
  const cats = (await storedRecords(pfp))
      .find((record) => record.url.endsWith('cat'));
  await pfp.probe('movePages')(1, [cats.id], art.id);
  const moved = (await storedRecords(pfp)).find((r) => r.id === cats.id);
  const later = Date.now() + 1;
  // Renamed elsewhere, and filed under a folder merged into Art there.
  await paste(pfp, exportText([
    syncEntry(cats.id, '/posts?tags=cat', {title: 'Cats 2',
      sortOrder: moved.sortOrder, createdAt: cats.createdAt,
      updatedAt: later, folderId: 'folder-gone-1', folderAt: later}),
  ], {folders: [
    {id: 'folder-gone-1', name: '', sortOrder: 0, pinned: false,
      createdAt: BASE_TIME, updatedAt: later, deletedAt: later,
      mergedInto: art.id},
  ]}), previewed(pfp));
  assert.deepEqual(changeLines(pfp)[0], [['Cats → Cats 2', '/posts?tags=cat']]);
});

test('an Add preview\'s "Into" line follows the ticks (review of FR21)',
    async () => {
      const pfp = await openImport();
      await paste(pfp, exportText([
        {url: '/pools/1', title: 'Pool one'},
        {url: '/pools/2', title: 'Pool two'},
      ], {user_id: 2, user_name: 'noa'}), previewed(pfp));
      const into = pfp.$('.pfp-import-into');
      assert.equal(into.hidden, false);
      assert.equal(into.textContent, 'Into a new folder, Imported');
      const none = pfp.$$('.pfp-import-select button')
          .find((each) => each.textContent === 'Select none');
      none.click();
      assert.equal(into.hidden, true);
      assert.equal(apply(pfp).disabled, true);
      pfp.$$('.pfp-import-list input')[1].click();
      assert.equal(into.hidden, false);
    });
