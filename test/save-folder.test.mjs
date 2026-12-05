/**
 * The save dialog's Folder field (feature F, F.4): no folder, a folder of
 * the account in the list's order, or a new one named in the dialog and
 * made only when the page is saved (F-16).
 */
import {test, after} from 'node:test';
import assert from 'node:assert/strict';
import {
  SITE, danbooruBody, jsonResponse, loadScript, pageReady, plain, press,
  seededDatabase, settle, storedRecords, waitFor,
} from './harness.mjs';

const PAGE_URL = `${SITE}/posts?tags=touhou`;

const opened = [];
after(async () => {
  await settle(20);
  for (const pfp of opened) pfp.close();
});

/** A Danbooru page with the navbar, ready for use. */
async function ready({url = PAGE_URL, saved = [], fetch, confirm} = {}) {
  const pfp = loadScript({
    url,
    title: 'touhou | Danbooru',
    body: danbooruBody('<p>content</p>'),
    indexedDB: await seededDatabase(saved),
    ...(fetch ? {fetch} : {}),
    // Our question window is answered by the harness: no unless told.
    ...(confirm === undefined ? {} : {confirm}),
  });
  opened.push(pfp);
  await pageReady(pfp);
  return pfp;
}

async function openDialog(pfp) {
  press(pfp, 'KeyB', {shiftKey: true});
  await waitFor(() => pfp.$('#pfp-dialog') !== null);
}

const button = (pfp, text) => pfp.$$('#pfp-dialog button')
    .find((each) => each.textContent === text);
const select = (pfp) => pfp.$('#pfp-dialog select[name=folder]');
const nameInput = (pfp) => pfp.$('#pfp-dialog input[name=folderName]');
const nameField = (pfp) => nameInput(pfp).closest('.pfp-field');
const folderNote = (pfp) => pfp.$('#pfp-dialog .pfp-folder-note');
const formError = (pfp) => pfp.$('#pfp-dialog .pfp-form-error').textContent;
const toast = (pfp) => pfp.$('#pfp-toast .pfp-toast-text')?.textContent;
const folders = async (pfp) => plain(await pfp.probe('listFolders')(1));

function type(pfp, field, value) {
  field.value = value;
  field.dispatchEvent(new pfp.window.Event('input', {bubbles: true}));
}

function choose(pfp, value) {
  select(pfp).value = value;
  select(pfp).dispatchEvent(new pfp.window.Event('change', {bubbles: true}));
}

/** The records of the account that are saved, by address. */
async function saved(pfp) {
  return new Map((await storedRecords(pfp))
      .filter((r) => r.deletedAt === null).map((r) => [r.url, r]));
}

test('the Folder field lists no folder, the folders in the list\'s order ' +
    'and New folder…, and a new page goes into none', async () => {
  const pfp = await ready();
  const create = (name) => pfp.probe('createFolder')(1, name).then(plain);
  const art = await create('Art');
  const tags = await create('Tags');
  const forum = await create('Forum');
  await pfp.probe('setFolderPinned')(1, art.id, true);
  await openDialog(pfp);
  const labels = pfp.$$('#pfp-dialog .pfp-field-label')
      .map((label) => label.textContent);
  assert.deepEqual(labels.slice(0, 3), ['Title', 'Folder', 'New folder name']);
  assert.equal(labels[3], 'Memo');
  assert.deepEqual([...select(pfp).options].map((o) => [o.value, o.text]), [
    ['', 'No folder (Unfiled)'],
    [art.id, 'Art'], [forum.id, 'Forum'], [tags.id, 'Tags'],
    ['new folder', 'New folder…'],
  ]);
  assert.equal(select(pfp).value, '');
  assert.equal(nameField(pfp).hidden, true);
  button(pfp, 'Save').click();
  await waitFor(() => pfp.$('#pfp-dialog') === null);
  const page = (await saved(pfp)).get(PAGE_URL);
  assert.equal(page.folderId, undefined);
  assert.equal(page.folderAt, undefined, 'a record as v2.4 wrote it');
  assert.equal(toast(pfp), 'Saved to Favorite Pages.');
});

test('a new page saved into a folder goes there and the toast names it',
    async () => {
      const pfp = await ready();
      const art = plain(await pfp.probe('createFolder')(1, 'Art'));
      await openDialog(pfp);
      choose(pfp, art.id);
      button(pfp, 'Save').click();
      await waitFor(() => pfp.$('#pfp-dialog') === null);
      const page = (await saved(pfp)).get(PAGE_URL);
      assert.equal(page.folderId, art.id);
      assert.equal(page.folderAt, page.updatedAt);
      assert.equal(toast(pfp), 'Saved to Favorite Pages, in "Art".');
    });

test('editing shows the page\'s folder; Update leaves it in place, and ' +
    'another choice moves it', async () => {
  const pfp = await ready();
  const art = plain(await pfp.probe('createFolder')(1, 'Art'));
  const tags = plain(await pfp.probe('createFolder')(1, 'Tags'));
  const first = plain(await pfp.probe('savePage')(1,
      {url: PAGE_URL, title: 'Touhou', folderId: art.id}));
  await pfp.probe('savePage')(1, {url: `${SITE}/pools/1`, title: 'Pool',
    folderId: art.id});
  await openDialog(pfp);
  assert.equal(select(pfp).value, art.id);
  type(pfp, pfp.$('#pfp-dialog input[name=title]'), 'Touhou 2');
  button(pfp, 'Update').click();
  await waitFor(() => pfp.$('#pfp-dialog') === null);
  let page = (await saved(pfp)).get(PAGE_URL);
  assert.equal(page.title, 'Touhou 2');
  assert.equal(page.folderId, art.id);
  assert.equal(page.sortOrder, first.sortOrder, 'its place in the folder');
  assert.equal(page.folderAt, first.folderAt, 'not moved');
  assert.equal(toast(pfp), 'Updated.');

  await openDialog(pfp);
  choose(pfp, tags.id);
  button(pfp, 'Update').click();
  await waitFor(() => pfp.$('#pfp-dialog') === null);
  page = (await saved(pfp)).get(PAGE_URL);
  assert.equal(page.folderId, tags.id);
  assert.ok(page.folderAt > first.folderAt);
  assert.equal(toast(pfp), 'Updated. Moved to "Tags".');

  await openDialog(pfp);
  choose(pfp, '');
  button(pfp, 'Update').click();
  await waitFor(() => pfp.$('#pfp-dialog') === null);
  page = (await saved(pfp)).get(PAGE_URL);
  assert.equal(page.folderId, undefined);
  assert.equal(toast(pfp), 'Updated. Moved out of its folder.');
});

test('a page whose folder was removed elsewhere shows no folder, and ' +
    'Update leaves its record as it is', async () => {
  const pfp = await ready({saved: [{url: '/posts?tags=touhou',
    title: 'Touhou', folderId: 'folder-gone-1', folderAt: 5}]});
  await openDialog(pfp);
  assert.equal(select(pfp).value, '');
  button(pfp, 'Update').click();
  await waitFor(() => pfp.$('#pfp-dialog') === null);
  const page = (await saved(pfp)).get(PAGE_URL);
  assert.equal(page.folderId, 'folder-gone-1');
  assert.equal(page.folderAt, 5);
});

test('New folder… asks for a name and makes the folder only when the page ' +
    'is saved', async () => {
  const pfp = await ready();
  await openDialog(pfp);
  choose(pfp, 'new folder');
  assert.equal(nameField(pfp).hidden, false);
  assert.equal(pfp.document.activeElement, nameInput(pfp));
  assert.equal(nameInput(pfp).getAttribute('maxlength'), '170');
  // Nothing that shows is no name.
  type(pfp, nameInput(pfp), ' ​ ');
  button(pfp, 'Save').click();
  await settle(5);
  assert.ok(pfp.$('#pfp-dialog'));
  assert.equal(formError(pfp), 'Give the new folder a name.');
  assert.equal(nameInput(pfp).getAttribute('aria-invalid'), 'true');
  assert.equal(pfp.document.activeElement, nameInput(pfp));
  assert.equal((await saved(pfp)).size, 0);
  assert.deepEqual(await folders(pfp), []);
  type(pfp, nameInput(pfp), '  Artists  I follow ');
  assert.equal(nameInput(pfp).hasAttribute('aria-invalid'), false);
  button(pfp, 'Save').click();
  await waitFor(() => pfp.$('#pfp-dialog') === null);
  const [made] = await folders(pfp);
  assert.equal(made.name, 'Artists I follow');
  assert.equal((await saved(pfp)).get(PAGE_URL).folderId, made.id);
  assert.equal(toast(pfp), 'Saved to Favorite Pages, in "Artists I follow".');
});

test('a new name a folder has already puts the page in that folder',
    async () => {
      const pfp = await ready();
      const art = plain(await pfp.probe('createFolder')(1, 'Art'));
      await openDialog(pfp);
      choose(pfp, 'new folder');
      type(pfp, nameInput(pfp), 'art');
      assert.equal(folderNote(pfp).hidden, false);
      assert.equal(folderNote(pfp).textContent,
          'You have a folder named "Art": it goes in there.');
      button(pfp, 'Save').click();
      await waitFor(() => pfp.$('#pfp-dialog') === null);
      assert.equal((await folders(pfp)).length, 1);
      assert.equal((await saved(pfp)).get(PAGE_URL).folderId, art.id);
      assert.equal(toast(pfp), 'Saved to Favorite Pages, in "Art".');
    });

test('closing after naming a new folder makes none; Esc asks first',
    async () => {
      const pfp = await ready();
      await openDialog(pfp);
      choose(pfp, 'new folder');
      type(pfp, nameInput(pfp), 'Later');
      nameInput(pfp).dispatchEvent(new pfp.window.KeyboardEvent('keydown',
          {key: 'Escape', bubbles: true, cancelable: true}));
      // Asked, and answered Keep editing.
      await waitFor(() => pfp.dialogs.length === 1);
      assert.equal(pfp.dialogs[0].message, 'Discard this page?');
      await settle(5);
      assert.ok(pfp.$('#pfp-dialog'));
      button(pfp, 'Cancel').click();
      await waitFor(() => pfp.$('#pfp-dialog') === null);
      assert.deepEqual(await folders(pfp), []);
      assert.equal((await saved(pfp)).size, 0);
    });

test('picking another folder alone counts as a change Esc asks about',
    async () => {
      const pfp = await ready({confirm: true});
      const art = plain(await pfp.probe('createFolder')(1, 'Art'));
      await openDialog(pfp);
      // Nothing changed: Esc closes at once.
      select(pfp).dispatchEvent(new pfp.window.KeyboardEvent('keydown',
          {key: 'Escape', bubbles: true, cancelable: true}));
      await waitFor(() => pfp.$('#pfp-dialog') === null);
      assert.equal(pfp.dialogs.length, 0);
      await openDialog(pfp);
      choose(pfp, art.id);
      select(pfp).dispatchEvent(new pfp.window.KeyboardEvent('keydown',
          {key: 'Escape', bubbles: true, cancelable: true}));
      await waitFor(() => pfp.$('#pfp-dialog') === null);
      assert.deepEqual(pfp.dialogs.map((each) => each.message),
          ['Discard this page?']);
      assert.equal((await saved(pfp)).size, 0);
    });

test('a folder removed while the dialog is open is said so, and nothing ' +
    'is saved', async () => {
  const pfp = await ready();
  const art = plain(await pfp.probe('createFolder')(1, 'Art'));
  await openDialog(pfp);
  choose(pfp, art.id);
  await pfp.probe('removeFolder')(1, art.id);
  button(pfp, 'Save').click();
  await waitFor(() => formError(pfp) !== '');
  assert.equal(formError(pfp),
      'This folder was removed meanwhile. Pick another.');
  assert.equal((await saved(pfp)).size, 0);
});

test('an artist\'s other page moved here keeps its folder unless another ' +
    'is picked', async () => {
  const artistFetch = async () => jsonResponse([{id: 10, name: 'zun'}]);
  for (const pick of [false, true]) {
    const pfp = await ready({url: `${SITE}/wiki_pages/zun`,
      fetch: artistFetch});
    const art = plain(await pfp.probe('createFolder')(1, 'Art'));
    const tags = plain(await pfp.probe('createFolder')(1, 'Tags'));
    const artist = plain(await pfp.probe('savePage')(1,
        {url: `${SITE}/artists/10`, title: 'ZUN', folderId: art.id}));
    await openDialog(pfp);
    const primary = pfp.$('#pfp-dialog button[type=submit]');
    await waitFor(() => primary.textContent === 'Move it here' &&
      !primary.disabled);
    assert.equal(select(pfp).value, art.id, 'the folder it is in');
    if (pick) choose(pfp, tags.id);
    primary.click();
    await waitFor(() => pfp.$('#pfp-dialog') === null);
    const moved = (await saved(pfp)).get(`${SITE}/wiki_pages/zun`);
    assert.equal(moved.id, artist.id);
    assert.equal(moved.folderId, pick ? tags.id : art.id);
    assert.equal(moved.sortOrder === artist.sortOrder, !pick);
    assert.equal(toast(pfp), pick ?
      'Moved here from its artist page. Moved to "Tags".' :
      'Moved here from its artist page.');
  }
});

test('a folder picked before the artist check answers says what moving ' +
    'it here does; Esc with the twin\'s own folder does not ask',
async () => {
  let answer;
  const answered = new Promise((resolve) => (answer = resolve));
  const pfp = await ready({url: `${SITE}/wiki_pages/zun`,
    fetch: async () => {
      await answered;
      return jsonResponse([{id: 10, name: 'zun'}]);
    }});
  const art = plain(await pfp.probe('createFolder')(1, 'Art'));
  const tags = plain(await pfp.probe('createFolder')(1, 'Tags'));
  const artist = plain(await pfp.probe('savePage')(1,
      {url: `${SITE}/artists/10`, title: 'ZUN', folderId: art.id}));
  await openDialog(pfp);
  choose(pfp, tags.id);
  answer();
  const primary = pfp.$('#pfp-dialog button[type=submit]');
  await waitFor(() => primary.textContent === 'Move it here');
  const note = () => pfp.$$('#pfp-dialog .pfp-field-note')
      .find((each) => each.textContent.startsWith('This artist')).textContent;
  assert.equal(select(pfp).value, tags.id, 'the pick stays');
  assert.match(note(),
      /Moving it here keeps its memo and puts it at the top of "Tags"\.$/);
  choose(pfp, '');
  assert.match(note(), /keeps its memo and takes it out of its folder\.$/);
  choose(pfp, 'new folder');
  assert.match(note(), /keeps its memo and puts it in the new folder\.$/);
  type(pfp, nameInput(pfp), 'art');
  assert.match(note(), /keeps its memo, folder, place and pin\.$/,
      'the name of the folder it is in');
  choose(pfp, art.id);
  assert.match(note(), /keeps its memo, folder, place and pin\.$/);
  // Back at the twin's folder: nothing to lose, so Esc closes.
  press(pfp, 'Escape', {target: select(pfp)});
  await waitFor(() => pfp.$('#pfp-dialog') === null);
  assert.equal(pfp.dialogs.length, 0, 'not asked');
  const kept = (await saved(pfp)).get(`${SITE}/artists/10`);
  assert.equal(kept.updatedAt, artist.updatedAt);
});

test('New folder… with the name of the page\'s folder moves nothing',
    async () => {
      const pfp = await ready();
      const art = plain(await pfp.probe('createFolder')(1, 'Art'));
      const page = plain(await pfp.probe('savePage')(1,
          {url: PAGE_URL, title: 'touhou', folderId: art.id}));
      await openDialog(pfp);
      assert.equal(select(pfp).value, art.id);
      choose(pfp, 'new folder');
      type(pfp, nameInput(pfp), ' ART ');
      button(pfp, 'Update').click();
      await waitFor(() => pfp.$('#pfp-dialog') === null);
      assert.equal(toast(pfp), 'Updated.');
      const kept = (await saved(pfp)).get(PAGE_URL);
      assert.equal(kept.updatedAt, page.updatedAt, 'nothing written');
      assert.equal((await folders(pfp)).length, 1);
    });

test('New folder… in an edit makes the folder and moves the page there',
    async () => {
      const pfp = await ready();
      const art = plain(await pfp.probe('createFolder')(1, 'Art'));
      await pfp.probe('savePage')(1,
          {url: PAGE_URL, title: 'touhou', folderId: art.id});
      await openDialog(pfp);
      choose(pfp, 'new folder');
      type(pfp, nameInput(pfp), 'Games');
      button(pfp, 'Update').click();
      await waitFor(() => pfp.$('#pfp-dialog') === null);
      assert.equal(toast(pfp), 'Updated. Moved to "Games".');
      const games = (await folders(pfp)).find((each) => each.name === 'Games');
      assert.equal((await saved(pfp)).get(PAGE_URL).folderId, games.id);
    });

test('arrow keys passing New folder… leave the focus on the Folder ' +
    'choice; a pointer\'s pick takes it to the name', async () => {
  const pfp = await ready();
  await openDialog(pfp);
  select(pfp).focus();
  select(pfp).dispatchEvent(new pfp.window.KeyboardEvent('keydown',
      {key: 'ArrowDown', bubbles: true}));
  choose(pfp, 'new folder');
  assert.equal(nameField(pfp).hidden, false);
  assert.equal(pfp.document.activeElement, select(pfp), 'by key');
  choose(pfp, '');
  select(pfp).dispatchEvent(new pfp.window.MouseEvent('pointerdown',
      {bubbles: true}));
  choose(pfp, 'new folder');
  assert.equal(pfp.document.activeElement, nameInput(pfp), 'by pointer');
});

test('a folder removed while the dialog is open is no longer offered, ' +
    'and a folder error goes once the folder is changed', async () => {
  const pfp = await ready();
  const art = plain(await pfp.probe('createFolder')(1, 'Art'));
  await openDialog(pfp);
  choose(pfp, art.id);
  await pfp.probe('removeFolder')(1, art.id);
  button(pfp, 'Save').click();
  await waitFor(() => formError(pfp) !== '');
  assert.equal(formError(pfp),
      'This folder was removed meanwhile. Pick another.');
  assert.deepEqual([...select(pfp).options].map((each) => each.text),
      ['No folder (Unfiled)', 'New folder…']);
  assert.equal(select(pfp).value, '');
  choose(pfp, 'new folder');
  assert.equal(formError(pfp), '', 'cleared by a new pick');
  button(pfp, 'Save').click();
  await waitFor(() => formError(pfp) !== '');
  assert.equal(formError(pfp), 'Give the new folder a name.');
  type(pfp, nameInput(pfp), 'A');
  assert.equal(formError(pfp), '', 'cleared by typing a name');
});

test('an error that is not the folder\'s stays when the folder changes, ' +
    'and a save that fails makes no folder', async () => {
  const pfp = await ready();
  const page = plain(await pfp.probe('savePage')(1,
      {url: PAGE_URL, title: 'touhou'}));
  await openDialog(pfp);
  await waitFor(() => !button(pfp, 'Update').disabled);
  // Removed meanwhile from another tab: the edit is refused.
  await pfp.probe('removePages')(1, [page.id]);
  choose(pfp, 'new folder');
  type(pfp, nameInput(pfp), 'Games');
  button(pfp, 'Update').click();
  await waitFor(() => formError(pfp) !== '');
  const refused = formError(pfp);
  assert.equal(refused, 'This page was already removed.');
  assert.deepEqual(await folders(pfp), [], 'no folder made');
  choose(pfp, '');
  assert.equal(formError(pfp), refused);
});

test('at 1,000 folders New folder… says so and saves nothing', async () => {
  const pfp = await ready();
  const requestToPromise = pfp.probe('requestToPromise');
  await pfp.probe('withStore')('folders', 'readwrite', async (store) => {
    for (let i = 0; i < 1000; i++) {
      await requestToPromise(store.put({
        id: `folder-${String(i).padStart(4, '0')}`, userId: 1,
        name: `F${i}`, sortOrder: i * 1000, pinned: false, createdAt: 1,
        updatedAt: 1, deletedAt: null,
      }));
    }
  });
  await openDialog(pfp);
  choose(pfp, 'new folder');
  type(pfp, nameInput(pfp), 'One more');
  button(pfp, 'Save').click();
  await waitFor(() => formError(pfp) !== '');
  assert.equal(formError(pfp), 'You have 1,000 folders, as many as ' +
      'Favorite Pages keeps. Remove some to add more.');
  assert.equal((await saved(pfp)).size, 0);
  choose(pfp, 'folder-0001');
  assert.equal(formError(pfp), '', 'a folder error goes with a new pick');
  button(pfp, 'Save').click();
  await waitFor(() => pfp.$('#pfp-dialog') === null);
  assert.equal((await saved(pfp)).get(PAGE_URL).folderId, 'folder-0001');
});

test('a pinned page moved to another folder: the dialog says it unpins ' +
    'it, and so does the toast (final review FR24)', async () => {
  const pfp = await ready();
  const art = plain(await pfp.probe('createFolder')(1, 'Art'));
  const tags = plain(await pfp.probe('createFolder')(1, 'Tags'));
  const page = plain(await pfp.probe('savePage')(1,
      {url: PAGE_URL, title: 'Touhou', folderId: art.id}));
  await pfp.probe('setPagePinned')(1, page.id, true);
  await openDialog(pfp);
  await waitFor(() => !button(pfp, 'Update').disabled);
  const pinNote = pfp.$('#pfp-dialog .pfp-pin-note');
  assert.equal(pinNote.hidden, true);
  choose(pfp, tags.id);
  assert.equal(pinNote.hidden, false);
  assert.equal(pinNote.textContent, 'Moving it unpins it.');
  choose(pfp, art.id);
  assert.equal(pinNote.hidden, true, 'its own folder moves nothing');
  choose(pfp, '');
  assert.equal(pinNote.hidden, false);
  choose(pfp, tags.id);
  button(pfp, 'Update').click();
  await waitFor(() => pfp.$('#pfp-dialog') === null);
  const moved = (await saved(pfp)).get(PAGE_URL);
  assert.equal(moved.folderId, tags.id);
  assert.equal(moved.pinned, false);
  assert.equal(toast(pfp), 'Updated. Moved to "Tags". No longer pinned.');

  // Not pinned: no word of it.
  await openDialog(pfp);
  await waitFor(() => !button(pfp, 'Update').disabled);
  choose(pfp, art.id);
  assert.equal(pfp.$('#pfp-dialog .pfp-pin-note').hidden, true);
  button(pfp, 'Update').click();
  await waitFor(() => pfp.$('#pfp-dialog') === null);
  assert.equal(toast(pfp), 'Updated. Moved to "Art".');
});

test('a pinned artist page moved here into another folder says it comes ' +
    'unpinned (final review FR24)', async () => {
  const pfp = await ready({url: `${SITE}/wiki_pages/zun`,
    fetch: async () => jsonResponse([{id: 10, name: 'zun'}])});
  const art = plain(await pfp.probe('createFolder')(1, 'Art'));
  const tags = plain(await pfp.probe('createFolder')(1, 'Tags'));
  const artist = plain(await pfp.probe('savePage')(1,
      {url: `${SITE}/artists/10`, title: 'ZUN', folderId: art.id}));
  await pfp.probe('setPagePinned')(1, artist.id, true);
  await openDialog(pfp);
  const primary = pfp.$('#pfp-dialog button[type=submit]');
  await waitFor(() => primary.textContent === 'Move it here' &&
    !primary.disabled);
  const note = () => pfp.$$('#pfp-dialog .pfp-field-note')
      .find((each) => each.textContent.startsWith('This artist')).textContent;
  assert.match(note(), /keeps its memo, folder, place and pin\.$/);
  choose(pfp, tags.id);
  assert.match(note(), /puts it at the top of "Tags", unpinned\.$/);
  choose(pfp, '');
  assert.match(note(), /takes it out of its folder, unpinned\.$/);
  // The twin's note says it: no second line.
  assert.equal(pfp.$('#pfp-dialog .pfp-pin-note').hidden, true);
  choose(pfp, tags.id);
  primary.click();
  await waitFor(() => pfp.$('#pfp-dialog') === null);
  assert.equal(toast(pfp), 'Moved here from its artist page. ' +
      'Moved to "Tags". No longer pinned.');
});

test('a folder removed while the dialog is open: the choice goes back to ' +
    'the page\'s own folder, so the next Update moves nothing (final ' +
    'review FR24)', async () => {
  const pfp = await ready();
  const art = plain(await pfp.probe('createFolder')(1, 'Art'));
  const tags = plain(await pfp.probe('createFolder')(1, 'Tags'));
  const page = plain(await pfp.probe('savePage')(1,
      {url: PAGE_URL, title: 'Touhou', folderId: art.id}));
  await openDialog(pfp);
  await waitFor(() => !button(pfp, 'Update').disabled);
  choose(pfp, tags.id);
  await pfp.probe('removeFolder')(1, tags.id);
  button(pfp, 'Update').click();
  await waitFor(() => formError(pfp) !== '');
  assert.equal(formError(pfp),
      'This folder was removed meanwhile. Pick another.');
  assert.equal(select(pfp).value, art.id);
  assert.deepEqual([...select(pfp).options].map((each) => each.text),
      ['No folder (Unfiled)', 'Art', 'New folder…']);
  assert.equal(nameField(pfp).hidden, true);
  button(pfp, 'Update').click();
  await waitFor(() => pfp.$('#pfp-dialog') === null);
  const kept = (await saved(pfp)).get(PAGE_URL);
  assert.equal(kept.folderId, art.id);
  assert.equal(kept.folderAt, page.folderAt, 'not moved');
});

test('"No longer pinned" says what the move did to the page as stored, ' +
    'pinned or unpinned meanwhile in another tab (review of FR24)',
async () => {
  for (const pinnedMeanwhile of [true, false]) {
    const pfp = await ready();
    const art = plain(await pfp.probe('createFolder')(1, 'Art'));
    const tags = plain(await pfp.probe('createFolder')(1, 'Tags'));
    const page = plain(await pfp.probe('savePage')(1,
        {url: PAGE_URL, title: 'Touhou', folderId: art.id}));
    if (!pinnedMeanwhile) await pfp.probe('setPagePinned')(1, page.id, true);
    await openDialog(pfp);
    await waitFor(() => !button(pfp, 'Update').disabled);
    await pfp.probe('setPagePinned')(1, page.id, pinnedMeanwhile);
    choose(pfp, tags.id);
    button(pfp, 'Update').click();
    await waitFor(() => pfp.$('#pfp-dialog') === null);
    assert.equal(toast(pfp), pinnedMeanwhile ?
      'Updated. Moved to "Tags". No longer pinned.' :
      'Updated. Moved to "Tags".');
    assert.equal((await saved(pfp)).get(PAGE_URL).pinned, false);
  }
});
