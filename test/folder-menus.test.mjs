/**
 * What is done to folders and their pages from the list page (feature F,
 * F.5b): a page's Move to folder… and its window (F-16), with Undo; a
 * folder row's Rename and Remove (F-9), with Undo; the ⋯ menus on a PC and
 * on a phone.
 */
import {test, after} from 'node:test';
import assert from 'node:assert/strict';
import {
  BASE_TIME, LIST_URL, NOT_FOUND, SITE, danbooruBody, loadScript, pageReady, plain, press, seededDatabase, settle,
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
 * @param {!Object=} options loadScript's, and `url`.
 */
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
    {url: '/posts?tags=a', title: 'Loose A', sortOrder: 1000},
    {url: '/posts?tags=b', title: 'Loose B', sortOrder: 2000},
    {url: '/artists/1', title: 'Artist one', folderId: 'f-art',
      sortOrder: 100},
    {url: '/forum_topics/9', title: 'Topic nine', folderId: 'f-art',
      sortOrder: 200},
  ],
};

const rowsOf = (pfp) => pfp.$$('.pfp-row');
const labelOf = (row) => row.classList.contains('pfp-folder-row') ?
  `[${row.querySelector('.pfp-folder-link').textContent}]` :
  row.querySelector('.pfp-col-title > a').textContent;
const labels = (pfp) => rowsOf(pfp).map(labelOf);
const rowOf = (pfp, label) => rowsOf(pfp).find((row) =>
  labelOf(row) === label);
const toast = (pfp) => pfp.$('#pfp-toast')?.textContent ?? '';
const undo = (pfp) => pfp.$('#pfp-toast .pfp-toast-action');
const dialog = (pfp) => pfp.$('.pfp-dialog:not(.pfp-confirm)');

/** @return {!Array<string>} The open ⋯ menu's items, separators as '—'. */
function menuItems(pfp) {
  return [...pfp.$('.pfp-menu').children].map((item) =>
    item.classList.contains('pfp-menu-separator') ? '—' : item.textContent);
}

function pressMenu(pfp, label) {
  pfp.$$('.pfp-menu .pfp-menu-item')
      .find((item) => item.textContent === label).click();
}

/** @return {!Array<!Object>} The picker's choices as shown. */
function picks(pfp) {
  return [...dialog(pfp).querySelectorAll('.pfp-folder-picks label')]
      .map((label) => ({
        text: label.textContent,
        disabled: label.querySelector('input').disabled,
      }));
}

function pick(pfp, text) {
  [...dialog(pfp).querySelectorAll('.pfp-folder-picks label')]
      .find((label) => label.querySelector('.pfp-pick-name').textContent ===
        text)
      .querySelector('input').click();
}

function type(pfp, field, value) {
  field.value = value;
  field.dispatchEvent(new pfp.window.Event('input', {bubbles: true}));
}

const primary = (pfp) => dialog(pfp).querySelector('.button-primary');

async function openPicker(pfp, title) {
  rowOf(pfp, title).querySelector('.pfp-row-menu-button').click();
  pressMenu(pfp, 'Move to folder…');
  await waitFor(() => dialog(pfp));
}

test('Move to folder… offers no folder, the folders and New folder…, ' +
    'moves the page and says so, with Undo', async () => {
  const pfp = await openList(SAMPLE);
  await openPicker(pfp, 'Loose A');
  assert.equal(dialog(pfp).querySelector('.pfp-dialog-heading').textContent,
      'Move to folder');
  assert.equal(dialog(pfp).querySelector('.pfp-move-what').textContent,
      'Loose A');
  assert.deepEqual(picks(pfp), [
    {text: 'No folder (Unfiled)(now)', disabled: true},
    {text: 'Art', disabled: false},
    {text: 'Tag gardening', disabled: false},
    {text: 'New folder…', disabled: false},
  ]);
  assert.equal(primary(pfp).disabled, true, 'nothing picked yet');
  assert.equal(pfp.document.activeElement.value, 'f-art',
      'the first choice offered has the focus');
  pick(pfp, 'Art');
  assert.equal(primary(pfp).disabled, false);
  primary(pfp).click();
  await waitFor(() => toast(pfp) === 'Moved to "Art".Undo');
  assert.equal(dialog(pfp), null);
  await waitFor(() => !labels(pfp).includes('Loose A'));
  assert.equal(rowOf(pfp, '[Art]').querySelector('.pfp-folder-count')
      .textContent, '3 pages');
  let stored = await storedRecords(pfp);
  assert.equal(stored.find((r) => r.title === 'Loose A').folderId, 'f-art');

  undo(pfp).click();
  await waitFor(() => toast(pfp) === 'Moved back.');
  await waitFor(() => labels(pfp).includes('Loose A'));
  assert.deepEqual(labels(pfp), ['Loose A', '[Art]', 'Loose B',
    '[Tag gardening]']);
  stored = await storedRecords(pfp);
  assert.ok(!('folderId' in stored.find((r) => r.title === 'Loose A')));
});

test('in a folder, its own folder is shown, not offered; No folder takes ' +
    'the page out', async () => {
  const pfp = await openList(SAMPLE, {url: `${LIST_URL}?folder=f-art`});
  await waitFor(() => labels(pfp)[0] === 'Artist one');
  await openPicker(pfp, 'Artist one');
  assert.deepEqual(picks(pfp).map((each) => each.disabled),
      [false, true, false, false]);
  assert.equal(picks(pfp)[1].text, 'Art(now)');
  pick(pfp, 'No folder (Unfiled)');
  primary(pfp).click();
  await waitFor(() => toast(pfp) === 'Moved out of its folder.Undo');
  await waitFor(() => labels(pfp).length === 1);
  assert.deepEqual(labels(pfp), ['Topic nine']);
  const stored = await storedRecords(pfp);
  assert.ok(!('folderId' in stored.find((r) => r.title === 'Artist one')));
});

test('New folder… asks for a name in the window, makes the folder only on ' +
    'Move, and Undo takes it away while it is empty', async () => {
  const pfp = await openList(SAMPLE);
  const folders = async () => plain(await pfp.probe('listFolders')(1))
      .map((folder) => folder.name).sort();

  // Cancel after typing makes none.
  await openPicker(pfp, 'Loose B');
  const nameField = () => dialog(pfp).querySelector('input[name=folderName]');
  assert.equal(nameField().closest('.pfp-field').hidden, true);
  pick(pfp, 'New folder…');
  assert.equal(nameField().closest('.pfp-field').hidden, false);
  assert.equal(pfp.document.activeElement, nameField());
  type(pfp, nameField(), 'Never made');
  [...dialog(pfp).querySelectorAll('button')]
      .find((button) => button.textContent === 'Cancel').click();
  await waitFor(() => !dialog(pfp));
  assert.deepEqual(await folders(), ['Art', 'Tag gardening']);

  await openPicker(pfp, 'Loose B');
  pick(pfp, 'New folder…');
  primary(pfp).click();
  await waitFor(() => dialog(pfp).querySelector('.pfp-form-error')
      .textContent === 'Give the new folder a name.');
  assert.equal(nameField().getAttribute('aria-invalid'), 'true');
  type(pfp, nameField(), 'art');
  assert.equal(dialog(pfp).querySelector('.pfp-folder-note').textContent,
      'You have a folder named "Art": it goes in there.');
  assert.equal(nameField().hasAttribute('aria-invalid'), false);
  type(pfp, nameField(), 'Fresh');
  assert.equal(dialog(pfp).querySelector('.pfp-folder-note').hidden, true);
  primary(pfp).click();
  await waitFor(() => toast(pfp) === 'Moved to "Fresh".Undo');
  await waitFor(() => labels(pfp).includes('[Fresh]'));
  assert.deepEqual(await folders(), ['Art', 'Fresh', 'Tag gardening']);
  assert.equal(rowOf(pfp, '[Fresh]').querySelector('.pfp-folder-count')
      .textContent, '1 page');

  undo(pfp).click();
  await waitFor(() => toast(pfp) === 'Moved back.');
  await waitFor(() => !labels(pfp).includes('[Fresh]'));
  assert.deepEqual(await folders(), ['Art', 'Tag gardening']);
  assert.ok(labels(pfp).includes('Loose B'));
});

test('a typed name a folder has takes the page into it; a page there ' +
    'already is said to be', async () => {
  const pfp = await openList(SAMPLE, {url: `${LIST_URL}?folder=f-art`});
  await waitFor(() => labels(pfp)[0] === 'Artist one');
  await openPicker(pfp, 'Artist one');
  pick(pfp, 'New folder…');
  type(pfp, dialog(pfp).querySelector('input[name=folderName]'), 'ART');
  primary(pfp).click();
  await waitFor(() => toast(pfp) === 'It is in "Art" already.');
  assert.equal(undo(pfp), null, 'nothing to undo');
  assert.equal(plain(await pfp.probe('listFolders')(1)).length, 2);
});

test('a folder that goes while the window is open is not offered again',
    async () => {
      const pfp = await openList(SAMPLE);
      await openPicker(pfp, 'Loose A');
      await pfp.probe('removeFolder')(1, 'f-tags');
      pick(pfp, 'Tag gardening');
      primary(pfp).click();
      await waitFor(() => dialog(pfp).querySelector('.pfp-form-error')
          .textContent !== '');
      assert.equal(dialog(pfp).querySelector('.pfp-form-error').hidden,
          false);
      assert.ok(!picks(pfp).some((each) => each.text === 'Tag gardening'));
      assert.equal(primary(pfp).disabled, true);
      const stored = await storedRecords(pfp);
      assert.ok(!('folderId' in stored.find((r) => r.title === 'Loose A')));
    });

test('a folder\'s ✎ renames it, refusing a name another folder has',
    async () => {
      const pfp = await openList(SAMPLE);
      rowOf(pfp, '[Art]').querySelector('.pfp-edit').click();
      await waitFor(() => dialog(pfp));
      assert.equal(dialog(pfp).querySelector('.pfp-dialog-heading')
          .textContent, 'Rename folder');
      const input = dialog(pfp).querySelector('input[name=name]');
      assert.equal(input.value, 'Art');
      assert.equal(pfp.document.activeElement, input);
      type(pfp, input, 'tag GARDENING');
      primary(pfp).click();
      await waitFor(() => dialog(pfp).querySelector('.pfp-form-error')
          .textContent === 'Another folder already has this name.');
      assert.equal(input.getAttribute('aria-invalid'), 'true');
      type(pfp, input, '  Artworks ');
      assert.equal(input.hasAttribute('aria-invalid'), false);
      primary(pfp).click();
      await waitFor(() => toast(pfp) === 'Renamed to "Artworks".');
      await waitFor(() => labels(pfp).includes('[Artworks]'));
      assert.equal(dialog(pfp), null);

      // The same name again changes nothing and says nothing more.
      rowOf(pfp, '[Artworks]').querySelector('.pfp-edit').click();
      await waitFor(() => dialog(pfp));
      const before = (await pfp.probe('listFolders')(1))
          .find((folder) => folder.id === 'f-art').updatedAt;
      primary(pfp).click();
      await waitFor(() => !dialog(pfp));
      const folder = (await pfp.probe('listFolders')(1))
          .find((each) => each.id === 'f-art');
      assert.equal(folder.updatedAt, before);
    });

test('a folder\'s ✕ asks with how many pages go with it, removes them ' +
    'together, and Undo brings both back', async () => {
  const pfp = await openList({
    ...SAMPLE,
    folders: [...SAMPLE.folders, {id: 'f-empty', name: 'Empty',
      sortOrder: 5000}],
  });
  rowOf(pfp, '[Art]').querySelector('.pfp-remove').click();
  await waitFor(() => toast(pfp) ===
    'Removed the folder "Art" and 2 saved pages.Undo');
  assert.deepEqual(pfp.dialogs.map((d) => d.message),
      ['Remove the folder "Art" and the 2 saved pages in it?']);
  await waitFor(() => !labels(pfp).includes('[Art]'));
  let stored = await storedRecords(pfp);
  assert.ok(stored.filter((r) => r.folderId === 'f-art')
      .every((r) => r.deletedAt));

  undo(pfp).click();
  await waitFor(() => toast(pfp) ===
    'Put back the folder "Art" and 2 saved pages.');
  await waitFor(() => labels(pfp).includes('[Art]'));
  assert.equal(rowOf(pfp, '[Art]').querySelector('.pfp-folder-count')
      .textContent, '2 pages');
  stored = await storedRecords(pfp);
  assert.ok(stored.every((r) => !r.deletedAt));

  rowOf(pfp, '[Empty]').querySelector('.pfp-remove').click();
  await waitFor(() => toast(pfp) === 'Removed the folder "Empty".Undo');
  assert.equal(pfp.dialogs.at(-1).message,
      'Remove the empty folder "Empty"?');
});

test('a page removed while the window is open: the move says so',
    async () => {
      const pfp = await openList(SAMPLE);
      await openPicker(pfp, 'Loose A');
      const id = (await storedRecords(pfp))
          .find((r) => r.title === 'Loose A').id;
      await pfp.probe('deletePages')(1, [id]);
      pick(pfp, 'Art');
      primary(pfp).click();
      await waitFor(() => toast(pfp) === 'The page was removed meanwhile.');
      await waitFor(() => !labels(pfp).includes('Loose A'));
    });

test('Undo of a folder\'s removal puts the folder back when its pages ' +
    'changed since, and says so', async () => {
  const pfp = await openList(SAMPLE);
  rowOf(pfp, '[Art]').querySelector('.pfp-remove').click();
  await waitFor(() => toast(pfp) ===
    'Removed the folder "Art" and 2 saved pages.Undo');
  // Saved again meanwhile: no longer as the removal left them.
  for (const url of ['/artists/1', '/forum_topics/9']) {
    await pfp.probe('savePage')(1, {url: `${SITE}${url}`, title: url});
  }
  undo(pfp).click();
  await waitFor(() => toast(pfp) === 'Put back the folder "Art". Its 2 ' +
    'saved pages changed since it was removed.');
});

test('Undo of a folder\'s removal with 1,000 folders by then puts its ' +
    'pages back in no folder, and says why (final review FR15)', async () => {
  const pfp = await openList(SAMPLE);
  rowOf(pfp, '[Art]').querySelector('.pfp-remove').click();
  await waitFor(() => toast(pfp) ===
    'Removed the folder "Art" and 2 saved pages.Undo');
  const requestToPromise = pfp.probe('requestToPromise');
  await pfp.probe('withStore')('folders', 'readwrite', async (store) => {
    for (let i = 0; i < 1000; i++) {
      await requestToPromise(store.put({
        id: `folder-${String(i).padStart(4, '0')}`, userId: 1,
        name: `F${i}`, sortOrder: 100000 + i, pinned: false, createdAt: 1,
        updatedAt: 1, deletedAt: null,
      }));
    }
  });
  undo(pfp).click();
  await waitFor(() => toast(pfp) === 'You have 1,000 folders, so "Art" ' +
    'could not come back: put back 2 saved pages, in no folder.');
  const stored = await storedRecords(pfp);
  assert.ok(stored.every((r) => !r.deletedAt));
});

test('a folder\'s ✕ answered no removes nothing', async () => {
  const pfp = await openList(SAMPLE, {confirm: false});
  rowOf(pfp, '[Art]').querySelector('.pfp-remove').click();
  await waitFor(() => pfp.dialogs.length === 1);
  await settle(5);
  assert.ok(labels(pfp).includes('[Art]'));
  const stored = await storedRecords(pfp);
  assert.ok(stored.every((r) => !r.deletedAt));
});

test('⋯ is on every row: Move to folder… whatever the order and the ' +
    'filter, the moves only where rows can move', async () => {
  const pfp = await openList(SAMPLE);
  const button = rowOf(pfp, 'Loose A').querySelector('.pfp-row-menu-button');
  assert.ok(!button.classList.contains('pfp-phone-only'));
  button.click();
  assert.deepEqual(menuItems(pfp), ['Move to folder…', '—', 'Move up',
    'Move down', '—', 'Move to previous list page', 'Move to next list page',
    '—', 'Move to top of list', 'Move to bottom of list']);
  button.click();
  type(pfp, pfp.$('.pfp-filter'), 'loose');
  await waitFor(() => labels(pfp).length === 2);
  const filtered = rowOf(pfp, 'Loose A')
      .querySelector('.pfp-row-menu-button');
  assert.ok(!filtered.classList.contains('pfp-phone-only'));
  filtered.click();
  assert.deepEqual(menuItems(pfp), ['Move to folder…']);
});

test('a folder row\'s ⋯ holds its moves; on a phone Rename and Remove too',
    async () => {
      const pc = await openList(SAMPLE);
      rowOf(pc, '[Art]').querySelector('.pfp-row-menu-button').click();
      assert.deepEqual(menuItems(pc), ['Move up', 'Move down', '—',
        'Move to previous list page', 'Move to next list page', '—',
        'Move to top of list', 'Move to bottom of list']);
      assert.ok(rowOf(pc, '[Art]').querySelector('.pfp-edit'));
      assert.equal(rowOf(pc, '[Art]').querySelector('.pfp-remove')
          .getAttribute('aria-label'), 'Remove the folder "Art"');

      const phone = await openList(SAMPLE, {phone: true});
      rowOf(phone, '[Art]').querySelector('.pfp-row-menu-button').click();
      assert.deepEqual(menuItems(phone).slice(0, 4),
          ['Rename', 'Remove', '—', 'Move up']);
      pressMenu(phone, 'Rename');
      await waitFor(() => dialog(phone));
      assert.equal(dialog(phone).querySelector('.pfp-dialog-heading')
          .textContent, 'Rename folder');
      [...dialog(phone).querySelectorAll('button')]
          .find((b) => b.textContent === 'Cancel').click();
      await waitFor(() => !dialog(phone));
      rowOf(phone, 'Loose A').querySelector('.pfp-row-menu-button').click();
      assert.deepEqual(menuItems(phone).slice(0, 5),
          ['Edit', 'Remove', '—', 'Move to folder…', '—']);
    });

/** SAMPLE with `count` more folders, Box 1 to Box `count`, after Art. */
function manyFolders(count) {
  return {
    ...SAMPLE,
    folders: [
      ...SAMPLE.folders,
      ...Array.from({length: count}, (_, i) => ({
        id: `f-box-${i + 1}`, name: `Box ${i + 1}`, sortOrder: 6000 + i,
      })),
    ],
  };
}

const shownPicks = (pfp) => picks(pfp).filter((_, i) =>
  !dialog(pfp).querySelectorAll('.pfp-folder-picks label')[i].hidden)
    .map((each) => each.text);

test('the Move window finds folders by name past 12 of them, Enter takes ' +
    'the first left (final review FR4)', async () => {
  const twelve = await openList(manyFolders(10));
  await openPicker(twelve, 'Loose A');
  assert.equal(dialog(twelve).querySelector('.pfp-folder-find'), null,
      '12 folders: no field');

  const pfp = await openList(manyFolders(11));
  await openPicker(pfp, 'Loose A');
  const find = dialog(pfp).querySelector('.pfp-folder-find');
  assert.equal(find.getAttribute('aria-label'), 'Find a folder');
  assert.equal(pfp.document.activeElement, find, 'the field has the focus');
  const nothing = find.nextElementSibling;
  assert.equal(nothing.hidden, true);
  type(pfp, find, 'GARDEN');
  assert.deepEqual(shownPicks(pfp),
      ['No folder (Unfiled)(now)', 'Tag gardening', 'New folder…']);
  type(pfp, find, 'box 1');
  assert.deepEqual(shownPicks(pfp).slice(1, -1),
      ['Box 1', 'Box 10', 'Box 11']);
  // Enter picks Box 1 and moves nothing yet.
  assert.equal(press(pfp, 'Enter', {target: find}).defaultPrevented, true);
  assert.equal(dialog(pfp).querySelector('input:checked').value, 'f-box-1');
  assert.equal(primary(pfp).disabled, false);
  assert.equal(toast(pfp), '');
  // The folder picked stays whatever is typed next.
  type(pfp, find, 'nothing like it');
  assert.deepEqual(shownPicks(pfp),
      ['No folder (Unfiled)(now)', 'Box 1', 'New folder…']);
  assert.equal(nothing.hidden, false);
  assert.equal(nothing.textContent, 'No folder has that name.');
  press(pfp, 'Enter', {target: find});
  assert.equal(dialog(pfp).querySelector('input:checked').value, 'f-box-1',
      'Enter with nothing found picks nothing else');
  type(pfp, find, 'art');
  press(pfp, 'Enter', {target: find});
  assert.equal(dialog(pfp).querySelector('input:checked').value, 'f-art');
  type(pfp, find, 'art');
  assert.deepEqual(shownPicks(pfp),
      ['No folder (Unfiled)(now)', 'Art', 'New folder…'],
      'Box 1, no longer picked, is left out at the next keystroke');
  type(pfp, find, '');
  assert.equal(shownPicks(pfp).length, 15, '13 folders and the two others');
  primary(pfp).click();
  await waitFor(() => toast(pfp) === 'Moved to "Art".Undo');
});

test('Enter in the Move window\'s field never picks the folder the page is ' +
    'in, nor anything with the field empty or held down (review of FR4)',
async () => {
  const pfp = await openList(manyFolders(11),
      {url: `${LIST_URL}?folder=f-art`});
  await waitFor(() => labels(pfp)[0] === 'Artist one');
  await openPicker(pfp, 'Artist one');
  const find = dialog(pfp).querySelector('.pfp-folder-find');
  const nothing = find.nextElementSibling;
  assert.equal(nothing.getAttribute('role'), 'status');
  // Held down from the menu item: its repeats pick nothing.
  type(pfp, find, 'box');
  assert.equal(press(pfp, 'Enter', {target: find, repeat: true})
      .defaultPrevented, true);
  assert.equal(dialog(pfp).querySelector('input:checked'), null);
  // Art, where the page is, is found but cannot be picked.
  type(pfp, find, 'art');
  assert.deepEqual(shownPicks(pfp),
      ['No folder (Unfiled)', 'Art(now)', 'New folder…']);
  assert.equal(nothing.hidden, false);
  assert.equal(nothing.textContent, 'No other folder has that name.');
  press(pfp, 'Enter', {target: find});
  assert.equal(dialog(pfp).querySelector('input:checked'), null);
  assert.equal(primary(pfp).disabled, true);
  // A folder picked stays when Enter is pressed with nothing typed.
  type(pfp, find, 'box 2');
  assert.equal(nothing.hidden, true);
  press(pfp, 'Enter', {target: find});
  assert.equal(dialog(pfp).querySelector('input:checked').value, 'f-box-2');
  type(pfp, find, '');
  press(pfp, 'Enter', {target: find});
  assert.equal(dialog(pfp).querySelector('input:checked').value, 'f-box-2');
});

test('on a phone the Move window\'s field does not take the focus',
    async () => {
      const pfp = await openList(manyFolders(11), {phone: true});
      rowOf(pfp, 'Loose A').querySelector('.pfp-row-menu-button').click();
      pressMenu(pfp, 'Move to folder…');
      await waitFor(() => dialog(pfp));
      assert.ok(dialog(pfp).querySelector('.pfp-folder-find'));
      assert.equal(pfp.document.activeElement.value, 'f-art');
    });

test('Tab reaches the folders as one stop, past a choice that is off ' +
    '(final review FR4)', async () => {
  const pfp = await openList(SAMPLE);
  await openPicker(pfp, 'Loose A');
  const cancel = [...dialog(pfp).querySelectorAll('button')]
      .find((button) => button.textContent === 'Cancel');
  cancel.focus();
  press(pfp, 'Tab');
  assert.equal(pfp.document.activeElement.value, 'f-art',
      'No folder is off, so the group\'s stop is Art');
  pick(pfp, 'Tag gardening');
  cancel.focus();
  press(pfp, 'Tab');
  assert.equal(pfp.document.activeElement.value, 'f-tags',
      'the ticked choice is the stop');
  press(pfp, 'Tab', {shiftKey: true});
  assert.equal(pfp.document.activeElement, cancel);
});

test('a folder\'s ✕ asks at once with the pages the list has in it, and ' +
    'the toast says how many went (final review FR16, its review)',
async () => {
  const pfp = await openList(SAMPLE, {confirm: 'manual'});
  assert.equal(rowOf(pfp, '[Art]').querySelector('.pfp-folder-count')
      .textContent, '2 pages');
  // Moved in elsewhere; this list has not heard of it yet.
  const id = (await storedRecords(pfp)).find((r) => r.title === 'Loose A').id;
  await pfp.probe('movePages')(1, [id], 'f-art');
  // A double click asks once, as the button is pressed.
  const remove = rowOf(pfp, '[Art]').querySelector('.pfp-remove');
  remove.click();
  remove.click();
  const questions = pfp.$$('.pfp-confirm');
  assert.equal(questions.length, 1);
  assert.equal(questions[0].querySelector('.pfp-confirm-text').textContent,
      'Remove the folder "Art" and the 2 saved pages in it?');
  questions[0].querySelector('.button-danger').click();
  await waitFor(() => toast(pfp) ===
    'Removed the folder "Art" and 3 saved pages.Undo');
  assert.equal(pfp.$$('.pfp-confirm').length, 0);
});

test('after Move to folder… and Rename the keyboard is back on the list ' +
    '(final review FR25)', async () => {
  const pfp = await openList(SAMPLE);
  await openPicker(pfp, 'Loose A');
  pick(pfp, 'Art');
  primary(pfp).click();
  await waitFor(() => !labels(pfp).includes('Loose A'));
  // The page left: the row now in its place.
  await waitFor(() => pfp.document.activeElement ===
    rowOf(pfp, '[Art]').querySelector('.pfp-row-menu-button'));

  rowOf(pfp, '[Tag gardening]').querySelector('.pfp-edit').click();
  await waitFor(() => dialog(pfp));
  type(pfp, dialog(pfp).querySelector('input[name=name]'), 'Gardens');
  primary(pfp).click();
  await waitFor(() => labels(pfp).includes('[Gardens]'));
  await waitFor(() => pfp.document.activeElement ===
    rowOf(pfp, '[Gardens]').querySelector('.pfp-edit'));
});

const subnav = (pfp, text) => pfp.$$('.pfp-subnav-action')
    .find((button) => button.textContent === text);

test('New folder makes an empty folder at the top of the list, refusing ' +
    'a name another folder has and an empty one (user request, ' +
    '2026-12-05)', async () => {
  const pfp = await openList(SAMPLE);
  subnav(pfp, 'New folder').click();
  await waitFor(() => dialog(pfp));
  assert.equal(dialog(pfp).querySelector('h2, .pfp-dialog-heading')
      ?.textContent ?? dialog(pfp).getAttribute('aria-label'), 'New folder');
  const name = dialog(pfp).querySelector('input[name=name]');
  assert.equal(pfp.document.activeElement, name);
  // Nothing typed.
  primary(pfp).click();
  await waitFor(() => name.getAttribute('aria-invalid') === 'true');
  assert.equal(dialog(pfp).querySelector('.pfp-form-error').textContent,
      'Give the folder a name.');
  // Another folder's name, letter case aside.
  type(pfp, name, 'ART');
  assert.equal(name.hasAttribute('aria-invalid'), false);
  primary(pfp).click();
  await waitFor(() => name.getAttribute('aria-invalid') === 'true');
  assert.equal(dialog(pfp).querySelector('.pfp-form-error').textContent,
      'Another folder already has this name.');
  type(pfp, name, '  Sketches ');
  primary(pfp).click();
  await waitFor(() => toast(pfp) === 'Made the folder "Sketches".');
  assert.equal(dialog(pfp), null);
  await waitFor(() => labels(pfp).includes('[Sketches]'));
  assert.equal(labels(pfp)[0], '[Sketches]', 'at the top');
  assert.equal(rowOf(pfp, '[Sketches]').querySelector('.pfp-folder-count')
      .textContent, '0 pages');
  const stored = plain(await pfp.probe('listAllFolders')(1))
      .filter((folder) => folder.name === 'Sketches');
  assert.equal(stored.length, 1);
  assert.equal(stored[0].deletedAt, null);
});

test('New folder from inside a folder makes it at the top and shows the ' +
    'top; closed, it makes nothing', async () => {
  const pfp = await openList(SAMPLE, {url: `${LIST_URL}?folder=f-art`});
  await waitFor(() => labels(pfp)[0] === 'Artist one');
  subnav(pfp, 'New folder').click();
  await waitFor(() => dialog(pfp));
  press(pfp, 'Escape');
  await waitFor(() => dialog(pfp) === null);
  assert.deepEqual(labels(pfp), ['Artist one', 'Topic nine']);
  assert.equal(plain(await pfp.probe('listAllFolders')(1)).length, 2);
  subnav(pfp, 'New folder').click();
  await waitFor(() => dialog(pfp));
  type(pfp, dialog(pfp).querySelector('input[name=name]'), 'Sketches');
  primary(pfp).click();
  await waitFor(() => labels(pfp).includes('[Sketches]'));
  assert.deepEqual(labels(pfp),
      ['[Sketches]', 'Loose A', '[Art]', 'Loose B', '[Tag gardening]']);
  assert.equal(new URL(pfp.window.location.href).searchParams.get('folder'),
      null);
});
