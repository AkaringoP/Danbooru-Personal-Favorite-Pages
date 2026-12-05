// Folders in storage (feature F, F.2): the folders store, pages in
// folders, moves and removals with their Undo, the purge, account
// isolation and the upgrade from a version 2 database.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {IDBFactory} from 'fake-indexeddb';
import {SITE, loadScript, plain, seed, storedRecords} from './harness.mjs';

const DB_NAME = 'PersonalFavoritePagesDB';
const DAY = 24 * 60 * 60 * 1000;
const at = (path) => SITE + path;

/**
 * A script on a blank page with its storage functions, as account 1.
 * @param {!Object=} options loadScript options.
 */
function storage(options = {}) {
  const pfp = loadScript({url: `${SITE}/static/blank`, ...options});
  const fn = (name) => (...args) => pfp.probe(name)(...args).then(plain);
  return {
    pfp,
    fn,
    create: (name, userId = 1) => fn('createFolder')(userId, name),
    save: (fields, userId = 1) => fn('savePage')(userId, fields),
    records: (userId = 1) => storedRecords(pfp, userId),
    folders: async (userId = 1) => plain(
        await pfp.probe('listAllFolders')(userId))
        .sort((a, b) => a.sortOrder - b.sortOrder),
  };
}

/** @return {!Promise<!Error>} What the promise was rejected with. */
async function refusal(promise) {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  assert.fail('expected a refusal');
}

const byUrl = (records, path) =>
  records.find((record) => record.url === at(path));

test('a new folder has a clean name and goes to the top of the list',
    async () => {
      const {pfp, create, save, folders} = storage();
      await seed(pfp, [{url: '/pools/1', sortOrder: -500}]);
      const page = await save({url: at('/pools/2'), title: 'Two'});
      const folder = await create('  Art\u202e  of\n the  day ');
      assert.equal(folder.name, 'Art of the day');
      assert.ok(folder.sortOrder < page.sortOrder);
      assert.equal(folder.pinned, false);
      assert.equal(folder.deletedAt, null);
      const second = await create('Next');
      assert.ok(second.sortOrder < folder.sortOrder, 'above the last one');
      assert.deepEqual((await folders()).map((each) => each.name),
          ['Next', 'Art of the day']);
      const page3 = await save({url: at('/pools/3'), title: 'Three'});
      assert.ok(page3.sortOrder < second.sortOrder, 'a page goes above too');
    });

test('a folder name is refused when empty or when another folder has it',
    async () => {
      const {create, fn} = storage();
      await create('Artists');
      assert.equal((await refusal(create(' \u202e\t\u0007'))).message,
          'folder name empty');
      // Nothing that shows: zero-width spaces and joiners, direction
      // marks, a Hangul filler.
      assert.equal((await refusal(create('\u200b \u200d\u200e\u3164')))
          .message, 'folder name empty');
      assert.equal((await create('a\u200b')).name, 'a\u200b');
      assert.equal((await refusal(create('ARTISTS'))).message,
          'folder exists');
      assert.equal((await refusal(create(' artists '))).message,
          'folder exists');
      // Two ways to write an e with an acute accent are one name (NFC).
      await create('Caf\u00e9');
      assert.equal((await refusal(create('cafe\u0301'))).message,
          'folder exists');
      // Another account may have the same name.
      assert.equal((await create('Artists', 2)).name, 'Artists');
      // A removed folder's name is free again.
      const removed = await create('Gone');
      await fn('removeFolder')(1, removed.id);
      assert.equal((await create('gone')).name, 'gone');
    });

test('a folder name is cut at 170 characters', async () => {
  const {create} = storage();
  const folder = await create('x'.repeat(400));
  assert.equal(folder.name.length, 170);
});

test('renaming keeps the folder\'s place, and a name that does not change ' +
    'writes nothing', async () => {
  const {create, fn, folders} = storage();
  const art = await create('Art');
  await create('Tags');
  const renamed = await fn('renameFolder')(1, art.id, 'art');
  assert.equal(renamed.name, 'art', 'its own name in another case');
  assert.equal(renamed.sortOrder, art.sortOrder);
  assert.ok(renamed.updatedAt >= art.updatedAt);
  const same = await fn('renameFolder')(1, art.id, '  art ');
  assert.equal(same.updatedAt, renamed.updatedAt);
  assert.equal((await refusal(fn('renameFolder')(1, art.id, 'TAGS')))
      .message, 'folder exists');
  assert.equal((await refusal(fn('renameFolder')(1, art.id, '')))
      .message, 'folder name empty');
  assert.equal((await refusal(fn('renameFolder')(2, art.id, 'Mine')))
      .message, 'folder not found', 'another account\'s folder');
  assert.deepEqual((await folders()).map((each) => each.name),
      ['Tags', 'art']);
});

test('no more than 1,000 live folders', async () => {
  const {pfp, create, fn} = storage();
  const requestToPromise = pfp.probe('requestToPromise');
  await pfp.probe('withStore')('folders', 'readwrite', async (store) => {
    for (let i = 0; i < 1000; i++) {
      await requestToPromise(store.put({
        id: `folder-${String(i).padStart(4, '0')}`, userId: 1,
        name: `F${i}`, sortOrder: i * 1000, pinned: false, createdAt: 1,
        updatedAt: 1, deletedAt: i === 0 ? 5 : null,
      }));
    }
  });
  // 999 live and one removal: room for one.
  const last = await create('Last');
  assert.equal((await refusal(create('One more'))).message, 'folders full');
  await fn('removeFolder')(1, last.id);
  assert.equal((await create('Again')).name, 'Again');
  assert.equal((await create('Theirs', 2)).name, 'Theirs',
      'another account counts its own');
});

test('Undo of a folder removal at 1,000 folders brings its pages back in ' +
    'no folder (final review FR15)', async () => {
  const {pfp, create, save, fn, records} = storage();
  const art = await create('Art');
  await save({url: at('/pools/1'), title: 'A', folderId: art.id});
  await save({url: at('/pools/2'), title: 'B', folderId: art.id});
  const removal = await fn('removeFolder')(1, art.id);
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
  const back = await fn('restoreFolder')(1, removal);
  assert.deepEqual(back, {folder: null, pages: 2, full: true});
  const stored = await records();
  for (const path of ['/pools/1', '/pools/2']) {
    const page = byUrl(stored, path);
    assert.equal(page.deletedAt, null);
    assert.equal(page.folderId, undefined);
  }
  // B, saved last, stood first in the folder.
  assert.ok(byUrl(stored, '/pools/2').sortOrder <
      byUrl(stored, '/pools/1').sortOrder, 'in the order they stood');
  assert.ok(byUrl(stored, '/pools/1').sortOrder < 0, 'at the top');
  assert.equal((await pfp.probe('listFolders')(1)).length, 1000);
});

test('a folder name compares without the characters that cannot be seen, ' +
    'and one of nothing else is empty (final review FR14)', async () => {
  const {pfp, create} = storage();
  const key = pfp.probe('folderNameKey');
  assert.equal(key('A\u200brt\ufe0f'), key('ART'));
  assert.equal(key('Art\u2800'), key('art'));
  await create('Art');
  assert.equal((await refusal(create('A\u200brt'))).message, 'folder exists');
  assert.equal((await refusal(create('Art\u3164'))).message, 'folder exists');
  for (const name of ['\u2800\u3164', '\u0301\u0301', '\u200b\ufe0f']) {
    assert.equal((await refusal(create(name))).message, 'folder name empty',
        JSON.stringify(name));
  }
  assert.equal((await create('Ar\u0301t')).name, 'Ar\u0301t'.normalize(),
      'a mark on a letter makes another name, kept as typed');
});

test('a name\'s key leaves out every character a font draws as nothing, ' +
    'but not what makes an emoji another picture (review of FR14)',
async () => {
  const {pfp, create} = storage();
  const key = pfp.probe('folderNameKey');
  // Khmer's and Mongolian's invisible ones.
  for (const unseen of ['\u17b4', '\u17b5', '\u180b', '\u180d', '\u180f']) {
    assert.equal(key(`Art${unseen}`), key('art'), JSON.stringify(unseen));
  }
  // A family is one picture, three people three; a flag of England is
  // not a black flag.
  const family = '\u{1f468}\u200d\u{1f469}\u200d\u{1f467}';
  assert.notEqual(key(family), key('\u{1f468}\u{1f469}\u{1f467}'));
  assert.equal(key('\u{1f468}\u{1f3fb}\u200d\u{1f469}'),
      '\u{1f468}\u{1f3fb}\u200d\u{1f469}', 'a skin tone before the joiner');
  assert.equal(key('\u2764\ufe0f\u200d\u{1f525}'), '\u2764\u200d\u{1f525}',
      'U+FE0F goes, the joiner stays');
  const england = '\u{1f3f4}\u{e0067}\u{e0062}\u{e0065}\u{e006e}\u{e0067}' +
    '\u{e007f}';
  assert.notEqual(key(england), key('\u{1f3f4}'));
  // A joiner that joins no emoji still goes.
  assert.equal(key('A\u200drt'), key('Art'));
  await create(family);
  assert.equal((await create('\u{1f468}\u{1f469}\u{1f467}')).name,
      '\u{1f468}\u{1f469}\u{1f467}');
  await create('\u{1f3f4}');
  assert.equal((await create(england)).name, england);
  assert.equal((await refusal(create('\u17b4'))).message, 'folder name empty');
});

test('a page moved into the head of a long chain of merges lands in the ' +
    'live folder at its end (review of FR1)', async () => {
  const {pfp, create, save, fn} = storage();
  const end = await create('End');
  const requestToPromise = pfp.probe('requestToPromise');
  const n = 100;
  await pfp.probe('withStore')('folders', 'readwrite', async (store) => {
    for (let i = 0; i < n; i++) {
      await requestToPromise(store.put({id: `link-${i}`, userId: 1, name: '',
        sortOrder: 0, pinned: false, createdAt: 1, updatedAt: 5,
        deletedAt: 5, mergedInto: i < n - 1 ? `link-${i + 1}` : end.id}));
    }
  });
  const page = await save({url: at('/posts?tags=a'), title: 'A',
    folderId: 'link-0'});
  assert.equal(page.folderId, end.id);
  const edited = await fn('updatePage')(1, page.id, {folderId: null});
  assert.equal(edited.folderId, undefined);
  const back = await fn('updatePage')(1, page.id, {folderId: 'link-3'});
  assert.equal(back.folderId, end.id);
});

test('a folder of the file merged here into one of its name is counted as ' +
    'merged, not as a removal kept to pass on (review of FR2)', async () => {
  const {pfp} = storage();
  const folder = (id, name, createdAt, deletedAt = null) => ({id, name,
    sortOrder: 0, pinned: false, createdAt, updatedAt: createdAt,
    deletedAt});
  const plan = pfp.probe('planFolders')(1,
      [{...folder('here-art', 'Art', 1), userId: 1}],
      [folder('file-art', 'art', 5), folder('file-gone', '', 2, 3)]);
  assert.deepEqual(plain(plan.joined), [{name: 'art', into: 'Art'}]);
  assert.equal(plan.kept, 1, 'the file\'s own removal only');
});

test('a chain of folders merged into one another resolves at once, and a ' +
    'loop resolves to none (final review FR1)', async () => {
  const {pfp} = storage();
  const chain = new pfp.window.Map();
  const n = 1000;
  for (let i = 0; i < n; i++) {
    chain.set(`f${i}`, {id: `f${i}`, deletedAt: i < n - 1 ? 5 : null,
      ...(i < n - 1 ? {mergedInto: `f${i + 1}`} : {})});
  }
  chain.set('x', {id: 'x', deletedAt: 5, mergedInto: 'y'});
  chain.set('y', {id: 'y', deletedAt: 5, mergedInto: 'x'});
  const resolve = pfp.probe('folderResolver')(chain);
  const started = performance.now();
  for (let page = 0; page < 10000; page++) {
    assert.equal(resolve(`f${page % n}`), `f${n - 1}`);
  }
  assert.ok(performance.now() - started < 1000,
      '10,000 pages along a chain of 1,000 in under a second');
  assert.equal(resolve('x'), null);
  assert.equal(resolve('y'), null);
  assert.equal(resolve('missing'), null);
  assert.equal(resolve(undefined), null);
  assert.equal(pfp.probe('resolveFolder')(chain, 'f0'), `f${n - 1}`);
});

test('a page saved into a folder by name goes into the folder of that ' +
    'name, or one made in the same write; a save that fails makes none',
async () => {
  const {pfp, create, save, fn, records, folders} = storage();
  const art = await create('Art');
  const one = await save({url: at('/pools/1'), title: 'One',
    folderName: ' ART '});
  assert.equal(one.folderId, art.id, 'letter case aside');
  const two = await save({url: at('/pools/2'), title: 'Two',
    folderName: 'Tags'});
  const tags = (await folders()).find((each) => each.name === 'Tags');
  assert.equal(two.folderId, tags.id);
  assert.ok(tags.sortOrder < art.sortOrder, 'made at the top');
  const moved = await fn('updatePage')(1, one.id, {folderName: 'Forum'});
  const forum = (await folders()).find((each) => each.name === 'Forum');
  assert.equal(moved.folderId, forum.id);
  assert.equal((await refusal(save({url: at('/pools/3'), title: 'Three',
    folderName: ' ​ '}))).message, 'folder name empty');
  assert.equal(byUrl(await records(), '/pools/3'), undefined);
  // A full list refuses a new page after the folder was made in the
  // write: the write is undone whole.
  const requestToPromise = pfp.probe('requestToPromise');
  await pfp.probe('withStore')('pages', 'readwrite', async (store) => {
    for (let i = 0; i < 9998; i++) {
      await requestToPromise(store.put({
        id: `page-${String(i).padStart(5, '0')}`, userId: 1,
        url: at(`/posts/${i}`), title: `P${i}`, memo: '', type: 'post',
        sortOrder: i, pinned: false, createdAt: 1, updatedAt: 1,
        deletedAt: null,
      }));
    }
  });
  assert.equal((await refusal(save({url: at('/pools/4'), title: 'Four',
    folderName: 'Never'}))).message, 'list full');
  assert.deepEqual((await folders()).map((each) => each.name).sort(),
      ['Art', 'Forum', 'Tags']);
});

test('a page is saved into a folder; a page in no folder keeps the record ' +
    'v2.4 wrote', async () => {
  const {create, save, records} = storage();
  const art = await create('Art');
  const plainPage = await save({url: at('/pools/1'), title: 'One'});
  assert.ok(!('folderId' in plainPage));
  assert.ok(!('folderAt' in plainPage), 'no folderAt on a page never filed');
  const filed = await save({url: at('/pools/2'), title: 'Two',
    folderId: art.id});
  assert.equal(filed.folderId, art.id);
  assert.equal(filed.folderAt, filed.updatedAt);
  const inNone = await save({url: at('/pools/3'), title: 'Three',
    folderId: null});
  assert.ok(!('folderId' in inNone));
  assert.ok(!('folderAt' in inNone), 'a new page has no other copy');
  assert.equal((await refusal(save({url: at('/pools/4'), title: 'Four',
    folderId: 'no-such-folder'}))).message, 'folder not found');
  assert.equal((await refusal(save({url: at('/pools/4'), title: 'Four',
    folderId: (await create('Theirs', 2)).id}))).message, 'folder not found',
  'another account\'s folder');
  assert.equal((await records()).length, 3);
});

test('saving a saved page into another folder moves it to the top of that ' +
    'folder, unpinned; a quick save leaves it where it is', async () => {
  const {create, save, fn, records} = storage();
  const art = await create('Art');
  const tags = await create('Tags');
  const one = await save({url: at('/pools/1'), title: 'One',
    folderId: art.id});
  await fn('setPagePinned')(1, one.id, true);
  await save({url: at('/pools/2'), title: 'Two', folderId: tags.id});
  const moved = await save({url: at('/pools/1'), title: 'One',
    folderId: tags.id});
  assert.equal(moved.folderId, tags.id);
  assert.equal(moved.pinned, false);
  const two = byUrl(await records(), '/pools/2');
  assert.ok(moved.sortOrder < two.sortOrder, 'above the folder\'s pages');
  // A quick save (no folder given) changes nothing.
  const again = await save({url: at('/pools/1'), title: 'One'});
  assert.equal(again.updatedAt, moved.updatedAt);
  assert.equal(again.folderId, tags.id);
  // Into the folder it is in: nothing written either.
  const same = await save({url: at('/pools/1'), title: 'One',
    folderId: tags.id});
  assert.equal(same.updatedAt, moved.updatedAt);
});

test('editing a page moves it into a folder and out again', async () => {
  const {create, save, fn} = storage();
  const art = await create('Art');
  const page = await save({url: at('/pools/1'), title: 'One'});
  const into = await fn('updatePage')(1, page.id, {folderId: art.id});
  assert.equal(into.folderId, art.id);
  assert.equal(into.folderAt, into.updatedAt);
  const out = await fn('updatePage')(1, page.id, {folderId: null});
  assert.ok(!('folderId' in out));
  assert.ok(out.folderAt >= into.folderAt);
  const kept = await fn('updatePage')(1, page.id, {title: 'Renamed'});
  assert.equal(kept.folderAt, out.folderAt, 'a title edit keeps the folder');
  assert.equal((await refusal(fn('updatePage')(1, page.id,
      {folderId: 'nowhere'}))).message, 'folder not found');
});

test('moving pages puts them at the top of the folder in the order given, ' +
    'and Undo puts them back', async () => {
  const {create, save, fn, records} = storage();
  const art = await create('Art');
  const old = await save({url: at('/pools/9'), title: 'In Art',
    folderId: art.id});
  const a = await save({url: at('/pools/1'), title: 'A'});
  const b = await save({url: at('/pools/2'), title: 'B'});
  await fn('setPagePinned')(1, b.id, true);
  const theirs = await save({url: at('/pools/3'), title: 'Theirs'}, 2);
  const move = await fn('movePages')(1, [b.id, a.id, old.id, theirs.id],
      art.id);
  assert.deepEqual(move.pages.map((page) => page.id), [b.id, a.id],
      'the page there already and another account\'s are left');
  let stored = await records();
  const inArt = stored.filter((page) => page.folderId === art.id)
      .map((page) => page.title);
  assert.deepEqual(inArt, ['B', 'A', 'In Art']);
  assert.ok(stored.every((page) => !page.pinned), 'unpinned');
  assert.equal((await records(2))[0].folderId, undefined);

  assert.equal(await fn('undoMove')(1, move), 2);
  stored = await records();
  assert.equal(byUrl(stored, '/pools/2').pinned, true);
  assert.equal(byUrl(stored, '/pools/2').sortOrder, move.pages[0].sortOrder);
  assert.ok(!('folderId' in byUrl(stored, '/pools/1')));
  assert.ok(byUrl(stored, '/pools/1').folderAt > move.at,
      'stamped again, so a sync carries it back');

  // A page changed since the move is not put back.
  const second = await fn('movePages')(1, [a.id, b.id], art.id);
  await new Promise((resolve) => setTimeout(resolve, 5));
  await fn('updatePage')(1, a.id, {title: 'A, edited'});
  assert.equal(await fn('undoMove')(1, second), 1);
  stored = await records();
  assert.equal(byUrl(stored, '/pools/1').folderId, art.id);
  assert.ok(!('folderId' in byUrl(stored, '/pools/2')));
  assert.equal(await fn('undoMove')(2, second), 0, 'not another account');
});

test('a move to a folder by name takes the folder of that name, or makes ' +
    'one in the same transaction; Undo takes away one it made while it is ' +
    'empty and unchanged (F-16)', async () => {
  const {create, save, fn, records, folders} = storage();
  const art = await create('Art');
  const a = await save({url: at('/pools/1'), title: 'A'});
  const b = await save({url: at('/pools/2'), title: 'B'});

  const held = await fn('movePages')(1, [a.id], {name: '  aRT '});
  assert.equal(held.folder.id, art.id, 'letter case aside');
  assert.equal(held.made, false);
  assert.equal((await folders()).length, 1);

  assert.equal((await refusal(fn('movePages')(1, [b.id], {name: ' '})))
      .message, 'folder name empty');
  const nothing = await fn('movePages')(1, [a.id], {name: 'Art'});
  assert.equal(nothing.pages.length, 0, 'there already');

  const made = await fn('movePages')(1, [b.id, a.id], {name: 'Fresh'});
  assert.equal(made.made, true);
  assert.equal(made.folder.name, 'Fresh');
  assert.deepEqual(made.pages.map((page) => page.id), [b.id, a.id]);
  let stored = await records();
  assert.ok(stored.every((page) => page.folderId === made.folder.id));
  assert.equal(await fn('undoMove')(1, made), 2);
  let fresh = (await folders()).find((f) => f.id === made.folder.id);
  assert.ok(fresh.deletedAt, 'empty and unchanged: taken away');
  stored = await records();
  assert.equal(byUrl(stored, '/pools/1').folderId, art.id);
  assert.ok(!('folderId' in byUrl(stored, '/pools/2')));

  // Renamed since, or holding a page that stayed: it stays.
  const again = await fn('movePages')(1, [b.id], {name: 'Fresh'});
  await new Promise((resolve) => setTimeout(resolve, 5));
  await fn('renameFolder')(1, again.folder.id, 'Kept');
  assert.equal(await fn('undoMove')(1, again), 1);
  fresh = (await folders()).find((f) => f.id === again.folder.id);
  assert.equal(fresh.deletedAt, null, 'renamed: kept');
  const third = await fn('movePages')(1, [b.id, a.id], {name: 'Third'});
  await new Promise((resolve) => setTimeout(resolve, 5));
  await fn('updatePage')(1, a.id, {title: 'A, edited'});
  assert.equal(await fn('undoMove')(1, third), 1);
  fresh = (await folders()).find((f) => f.id === third.folder.id);
  assert.equal(fresh.deletedAt, null, 'a page still in it: kept');

  // Nothing to move: no folder made.
  const none = await fn('movePages')(1, ['nowhere'], {name: 'Ghost'});
  assert.equal(none.made, false);
  assert.ok(!(await folders()).some((f) => f.name === 'Ghost'));
});

test('a move into a folder of another account, or a removed one, is refused',
    async () => {
      const {create, save, fn} = storage();
      const page = await save({url: at('/pools/1'), title: 'One'});
      const theirs = await create('Theirs', 2);
      assert.equal((await refusal(fn('movePages')(1, [page.id], theirs.id)))
          .message, 'folder not found');
      const gone = await create('Gone');
      await fn('removeFolder')(1, gone.id);
      assert.equal((await refusal(fn('movePages')(1, [page.id], gone.id)))
          .message, 'folder not found');
    });

test('a pin is kept within its folder, and a folder pins among the pages ' +
    'in no folder', async () => {
  const {create, save, fn, records, folders} = storage();
  const art = await create('Art');
  const top = await save({url: at('/pools/1'), title: 'Top'});
  await fn('setPagePinned')(1, top.id, true);
  const inside = await save({url: at('/pools/2'), title: 'Inside',
    folderId: art.id});
  const inside2 = await save({url: at('/pools/3'), title: 'Inside 2',
    folderId: art.id});
  // Pinned in its folder: the root's pinned page is not its neighbour.
  const pinned = await fn('setPagePinned')(1, inside.id, true);
  assert.equal(pinned.sortOrder, inside.sortOrder,
      'alone in its folder\'s pinned half, it stays where it was');
  const pinned2 = await fn('setPagePinned')(1, inside2.id, true);
  assert.ok(pinned2.sortOrder > pinned.sortOrder, 'after the folder\'s pin');

  const folder = await fn('setFolderPinned')(1, art.id, true);
  assert.equal(folder.pinned, true);
  const rootPin = byUrl(await records(), '/pools/1');
  assert.ok(folder.sortOrder > rootPin.sortOrder,
      'after the pinned page in no folder');
  const unpinned = await fn('setFolderPinned')(1, art.id, false);
  assert.equal(unpinned.pinned, false);
  assert.equal((await folders())[0].pinned, false);
  assert.equal((await refusal(fn('setFolderPinned')(2, art.id, true)))
      .message, 'folder not found');
});

test('folders take places in the custom order with pages', async () => {
  const {pfp, create, save, fn, folders, records} = storage();
  const art = await create('Art');
  const page = await save({url: at('/pools/1'), title: 'One'});
  await pfp.probe('reorderPages')(1, [[art.id, 5000], [page.id, 4000]]);
  assert.equal((await folders())[0].sortOrder, 5000);
  assert.equal((await records())[0].sortOrder, 4000);
  const theirs = await create('Theirs', 2);
  assert.equal((await refusal(fn('reorderPages')(1, [[theirs.id, 1]])))
      .message, 'page not found');
  assert.equal((await folders(2))[0].sortOrder, theirs.sortOrder);
});

test('a move or a pin stamps the page\'s place time (folderAt), in a ' +
    'folder or not', async () => {
  const {pfp, create, save, fn, records} = storage();
  const art = await create('Art');
  const inside = await save({url: at('/pools/1'), title: 'In',
    folderId: art.id});
  const outside = await save({url: at('/pools/2'), title: 'Out'});
  assert.equal(outside.folderAt, undefined, 'a new page in no folder');
  await new Promise((resolve) => setTimeout(resolve, 5));
  await pfp.probe('reorderPages')(1, [[inside.id, 777], [outside.id, 888],
    [art.id, 999]]);
  for (const path of ['/pools/1', '/pools/2']) {
    const record = byUrl(await records(), path);
    assert.ok(record.folderAt > inside.folderAt, path);
    assert.equal(record.folderAt, record.updatedAt, path);
  }
  assert.equal(byUrl(await records(), '/pools/1').folderId, art.id);
  assert.equal(byUrl(await records(), '/pools/2').folderId, undefined);
  await new Promise((resolve) => setTimeout(resolve, 5));
  const pinned = await fn('setPagePinned')(1, outside.id, true);
  assert.ok(pinned.folderAt > byUrl(await records(), '/pools/1').folderAt);
  assert.equal(pinned.folderAt, pinned.updatedAt);
  assert.equal(pinned.folderId, undefined);
});

test('removing a folder removes its pages with it, and Undo brings both back',
    async () => {
      const {pfp, create, save, fn, records, folders} = storage();
      const art = await create('Art');
      const tags = await create('Tags');
      const a = await save({url: at('/posts?tags=a'), title: 'A',
        memo: 'note', folderId: art.id});
      assert.equal(await pfp.probe('watchPage')(1, a, 5), 'watching');
      await save({url: at('/pools/2'), title: 'B', folderId: art.id});
      await save({url: at('/pools/3'), title: 'C', folderId: tags.id});
      await save({url: at('/pools/4'), title: 'D'});

      const removal = await fn('removeFolder')(1, art.id);
      assert.equal(removal.folder.name, 'Art');
      assert.deepEqual(removal.pages.map((page) => page.title).sort(),
          ['A', 'B']);
      let stored = await records();
      const gone = byUrl(stored, '/posts?tags=a');
      assert.equal(gone.deletedAt, removal.at);
      assert.equal(gone.memo, '');
      assert.equal(gone.title, '/posts?tags=a', 'no title kept (R8)');
      assert.ok(!gone.watch);
      assert.equal(gone.folderId, art.id, 'a removal keeps its folder');
      assert.equal(byUrl(stored, '/pools/3').deletedAt, null);
      assert.equal(byUrl(stored, '/pools/4').deletedAt, null);
      const tomb = (await folders()).find((each) => each.id === art.id);
      assert.equal(tomb.name, '', 'no name kept (R8)');
      assert.equal(tomb.deletedAt, removal.at);
      assert.deepEqual(plain(await pfp.probe('listFolders')(1))
          .map((each) => each.name), ['Tags']);

      const back = await fn('restoreFolder')(1, removal);
      assert.equal(back.pages, 2);
      assert.equal(back.folder.id, art.id);
      assert.equal(back.folder.name, 'Art');
      stored = await records();
      const a2 = byUrl(stored, '/posts?tags=a');
      assert.equal(a2.memo, 'note');
      assert.equal(a2.folderId, art.id);
      assert.equal(a2.watch, true);
      assert.deepEqual(plain(await pfp.probe('listFolders')(1))
          .map((each) => each.name).sort(), ['Art', 'Tags']);
      assert.deepEqual(await fn('restoreFolder')(1, removal),
          {folder: plain(back.folder), pages: 0}, 'once only');
    });

test('a folder removed whose name was taken again comes back into the ' +
    'folder holding the name', async () => {
  const {create, save, fn, records, folders} = storage();
  const art = await create('Art');
  await save({url: at('/pools/1'), title: 'One', folderId: art.id});
  const removal = await fn('removeFolder')(1, art.id);
  const again = await create('ART');
  await save({url: at('/pools/2'), title: 'Two', folderId: again.id});
  const back = await fn('restoreFolder')(1, removal);
  assert.equal(back.folder.id, again.id);
  assert.equal(back.pages, 1);
  const stored = await records();
  const one = byUrl(stored, '/pools/1');
  assert.equal(one.folderId, again.id);
  assert.ok(one.sortOrder < byUrl(stored, '/pools/2').sortOrder,
      'at the top of it');
  assert.deepEqual((await folders()).filter((each) => !each.deletedAt)
      .map((each) => each.name), ['ART']);
  assert.deepEqual(await fn('restoreFolder')(2, removal),
      {folder: null, pages: 0}, 'not another account');
});

test('pages coming back into the folder holding the name keep their order ' +
    'and lose their pins', async () => {
  const {create, save, fn, records} = storage();
  const art = await create('Art');
  const titles = ['P0', 'P1', 'P2', 'P3', 'P4', 'P5', 'P6', 'P7'];
  for (const title of titles) {
    await save({url: at(`/pools/${title.slice(1)}`), title, folderId: art.id});
  }
  const pinned = (await records()).find((page) => page.title === 'P3');
  await fn('setPagePinned')(1, pinned.id, true);
  const order = () => records().then((all) => all
      .filter((page) => !page.deletedAt)
      .sort((a, b) => Number(b.pinned) - Number(a.pinned) ||
          a.sortOrder - b.sortOrder)
      .map((page) => page.title));
  const before = await order();
  assert.deepEqual(before, ['P3', 'P7', 'P6', 'P5', 'P4', 'P2', 'P1', 'P0']);
  const removal = await fn('removeFolder')(1, art.id);
  const again = await create('art');
  await save({url: at('/pools/99'), title: 'Q', folderId: again.id});
  await fn('restoreFolder')(1, removal);
  assert.deepEqual(await order(), [...before, 'Q']);
  assert.ok((await records()).every((page) => !page.pinned));
});

test('a folder a sync brought back keeps its pages, though another folder ' +
    'has its old name', async () => {
  const {pfp, create, save, fn, records} = storage();
  const art = await create('Art');
  await save({url: at('/pools/1'), title: 'One', folderId: art.id});
  const removal = await fn('removeFolder')(1, art.id);
  // Another device renamed it after the removal: its version wins.
  const requestToPromise = pfp.probe('requestToPromise');
  await pfp.probe('withStore')('folders', 'readwrite', (store) =>
    requestToPromise(store.put({...removal.folder, name: 'Old art',
      updatedAt: removal.at + 5})));
  const other = await create('ART');
  const back = await fn('restoreFolder')(1, removal);
  assert.equal(back.folder.id, art.id);
  assert.equal(back.folder.name, 'Old art');
  const one = byUrl(await records(), '/pools/1');
  assert.equal(one.folderId, art.id);
  assert.notEqual(one.folderId, other.id);
});

test('a page that names a folder merged into another is in that folder, ' +
    'and goes with it', async () => {
  const {pfp, create, save, fn, records} = storage();
  const kept = await create('Art');
  const requestToPromise = pfp.probe('requestToPromise');
  // As a sync leaves two folders of one name (F.1): the later one removed,
  // naming the one kept.
  await pfp.probe('withStore')('folders', 'readwrite', (store) =>
    requestToPromise(store.put({id: 'merged-away-1', userId: 1, name: 'art',
      sortOrder: 0, pinned: false, createdAt: 2, updatedAt: 3, deletedAt: 3,
      mergedInto: kept.id})));
  const page = await save({url: at('/pools/1'), title: 'One'});
  await pfp.probe('withStore')('pages', 'readwrite', (store) =>
    requestToPromise(store.put({...page, folderId: 'merged-away-1'})));
  const all = new Map(plain(await pfp.probe('listAllFolders')(1))
      .map((each) => [each.id, each]));
  assert.equal(pfp.probe('resolveFolder')(all, 'merged-away-1'), kept.id);
  // Moving it into the folder it reads as in writes nothing.
  const move = await fn('movePages')(1, [page.id], kept.id);
  assert.equal(move.pages.length, 0);
  const removal = await fn('removeFolder')(1, kept.id);
  assert.equal(removal.pages.length, 1);
  assert.ok((await records())[0].deletedAt);
});

test('the purge drops old folder removals but keeps a merged folder a page ' +
    'still reads through', async () => {
  const {pfp, create, save, fn, folders} = storage();
  const requestToPromise = pfp.probe('requestToPromise');
  const kept = await create('Kept');
  const old = Date.now() - 40 * DAY;
  const tomb = (id, extra = {}) => ({id, userId: 1, name: '', sortOrder: 0,
    pinned: false, createdAt: 1, updatedAt: old, deletedAt: old, ...extra});
  await pfp.probe('withStore')('folders', 'readwrite', async (store) => {
    await requestToPromise(store.put(tomb('old-removal')));
    await requestToPromise(store.put(tomb('merged-used',
        {mergedInto: 'merged-mid'})));
    await requestToPromise(store.put(tomb('merged-mid',
        {mergedInto: kept.id})));
    await requestToPromise(store.put(tomb('merged-unused',
        {mergedInto: kept.id})));
    await requestToPromise(store.put(tomb('new-removal',
        {updatedAt: Date.now(), deletedAt: Date.now()})));
    await requestToPromise(store.put(tomb('theirs', {userId: 2})));
  });
  await pfp.probe('withStore')('folders', 'readwrite', (store) =>
    requestToPromise(store.put(tomb('plain-named'))));
  const page = await save({url: at('/pools/1'), title: 'One'});
  const page2 = await save({url: at('/pools/2'), title: 'Two'});
  await pfp.probe('withStore')('pages', 'readwrite', async (store) => {
    await requestToPromise(store.put({...page, folderId: 'merged-used'}));
    // A plain removal leads nowhere, kept or not.
    await requestToPromise(store.put({...page2, folderId: 'plain-named'}));
  });
  assert.equal(await fn('purgeTombstones')(1), 3);
  assert.deepEqual((await folders()).map((each) => each.id).sort(),
      [kept.id, 'merged-mid', 'merged-used', 'new-removal'].sort());
  assert.equal((await folders(2)).length, 1, 'another account\'s stays');
  assert.equal(await fn('purgeTombstones')(1), 0, 'nothing left to purge');
});

test('another account sees none of the folders and cannot change them',
    async () => {
      const {create, save, fn, folders} = storage();
      const art = await create('Art');
      await save({url: at('/pools/1'), title: 'One', folderId: art.id});
      assert.deepEqual(await folders(2), []);
      assert.equal((await refusal(fn('removeFolder')(2, art.id))).message,
          'folder not found');
      assert.equal((await folders())[0].deletedAt, null);
    });

test('writing a folder tells the list it changed (pageWriteListeners)',
    async () => {
      const {pfp, create, fn} = storage();
      let told = 0;
      const listener = () => told++;
      pfp.probe('pageWriteListeners').add(listener);
      const art = await create('Art');
      assert.equal(told, 1, 'create');
      await fn('renameFolder')(1, art.id, 'Arts');
      assert.equal(told, 2, 'rename');
      await fn('renameFolder')(1, art.id, 'Arts');
      assert.equal(told, 2, 'a rename that writes nothing tells nothing');
      await fn('listFolders')(1);
      assert.equal(told, 2, 'a read tells nothing');
      await fn('removeFolder')(1, art.id);
      assert.equal(told, 3, 'remove');
      pfp.probe('pageWriteListeners').delete(listener);
    });

test('a version 2 database keeps every record and gains the folders store',
    async () => {
      const indexedDB = new IDBFactory();
      const record = {
        id: 'old-0001', userId: 1, url: at('/pools/1'), title: 'Old pool',
        memo: 'kept', type: 'pool', sortOrder: 1000, pinned: true,
        createdAt: 1, updatedAt: 2, deletedAt: null, watch: true,
      };
      const state = {id: 'old-0001', userId: 1, check: {checkedAt: 5}};
      const db = await new Promise((resolve, reject) => {
        const request = indexedDB.open(DB_NAME, 2);
        request.onupgradeneeded = () => {
          const pages = request.result.createObjectStore('pages',
              {keyPath: 'id'});
          pages.createIndex('by_user', 'userId');
          pages.createIndex('by_user_url', ['userId', 'url'], {unique: true});
          pages.createIndex('by_user_created', ['userId', 'createdAt']);
          pages.createIndex('by_user_order', ['userId', 'sortOrder']);
          request.result.createObjectStore('settings', {keyPath: 'key'});
          request.result.createObjectStore('page_state', {keyPath: 'id'})
              .createIndex('by_user', 'userId');
        };
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      await new Promise((resolve, reject) => {
        const tx = db.transaction(['pages', 'page_state', 'settings'],
            'readwrite');
        tx.objectStore('pages').put(record);
        tx.objectStore('page_state').put(state);
        tx.objectStore('settings').put({key: 'global',
          value: {pageSize: 50}});
        tx.oncomplete = resolve;
        tx.onerror = () => reject(tx.error);
      });
      db.close();

      const {pfp, create, records, folders} = storage({indexedDB});
      assert.deepEqual(await records(), [record]);
      assert.deepEqual(await folders(), []);
      assert.equal((await pfp.probe('getSettings')()).pageSize, 50);
      assert.equal((await pfp.probe('listPageStates')(1)).size, 1);
      const art = await create('Art');
      assert.ok(art.sortOrder < record.sortOrder);
    });
