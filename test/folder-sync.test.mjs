// Folders in a Sync merge (feature F, F.3): the folder merge (planFolders)
// and a page's folder as its own register (folderAt, F-13), case by case
// (the F.1 scenarios S1-S7), then random histories on three devices and a
// 2.4.x one until none writes any more. Run against the bundle's planners.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {SITE, loadScript, plain} from './harness.mjs';

const at = (path) => SITE + path;

function script() {
  const pfp = loadScript({url: `${SITE}/static/blank`});
  return (name) => pfp.probe(name);
}

const page = (id, fields = {}) => ({
  id, userId: 1, url: at(`/pools/${id.replace(/\D/g, '') || 1}`),
  title: id, memo: '', type: 'pool', sortOrder: 0, pinned: false,
  createdAt: 1, updatedAt: 1, deletedAt: null, ...fields,
});
const folder = (id, name, fields = {}) => ({
  id, userId: 1, name, sortOrder: 0, pinned: false, createdAt: 1,
  updatedAt: 1, deletedAt: null, ...fields,
});
/** A record as a file lists it (no account). */
const entryOf = ({userId: _u, type: _t, ...rest}) => rest;

/**
 * planFolders' answer in the test realm, `merged` as an object by id.
 * @param {function(string): *} fn
 */
function planFolders(fn, ...args) {
  const {merged, ...rest} = fn('planFolders')(...args);
  return {...plain(rest), merged: Object.fromEntries(
      plain([...merged.values()]).map((f) => [f.id, f]))};
}

/** The live folder a folder id reads as, as resolveFolder reads it. */
function resolve(folders, id) {
  const byId = new Map(folders.map((f) => [f.id, f]));
  const seen = new Set();
  while (id !== undefined && !seen.has(id)) {
    seen.add(id);
    const f = byId.get(id);
    if (!f) return null;
    if (f.deletedAt === null) return id;
    id = f.mergedInto;
  }
  return null;
}

test('folders: the version changed last wins, and same names become the ' +
    'one made first', () => {
  const fn = script();
  const local = [
    folder('folder-a1', 'Art', {createdAt: 5, updatedAt: 5}),
    folder('folder-t1', 'Tags', {updatedAt: 9}),
  ];
  const file = [
    entryOf(folder('folder-a2', 'ART', {createdAt: 3, updatedAt: 3})),
    entryOf(folder('folder-t1', 'Tags renamed', {updatedAt: 8})),
    entryOf(folder('folder-n1', 'New', {updatedAt: 4})),
  ];
  const plan = planFolders(fn, 1, local, file);
  const merged = plan.merged;
  assert.equal(merged['folder-t1'].name, 'Tags', 'here changed later');
  assert.equal(merged['folder-a2'].deletedAt, null, 'made first: kept');
  assert.deepEqual(merged['folder-a1'], {...local[0], name: '',
    updatedAt: 6, deletedAt: 6, mergedInto: 'folder-a2'});
  assert.deepEqual(plan.added.sort(), ['ART', 'New']);
  assert.deepEqual(plan.removed, [], 'merged, not removed');
  assert.deepEqual(plan.joined, [{name: 'Art', into: 'ART'}]);
  assert.deepEqual(plan.renamed, []);
  assert.deepEqual(plan.moved, []);
  // The same whichever side holds which.
  const other = planFolders(fn, 1, file.map((f) => ({...f, userId: 1})),
      local.map(entryOf));
  assert.deepEqual(other.merged, merged);
  // A file from before folders leaves them as they are.
  const old = planFolders(fn, 1, local, null);
  assert.deepEqual(old.puts, []);
  assert.deepEqual(old.merged,
      Object.fromEntries(local.map((f) => [f.id, f])));
});

test('a file\'s folders are read with care: a live one names no folder ' +
    'it was merged into, and a name that shows nothing is no name', () => {
  const fn = script();
  const entry = (fields) => ({sortOrder: 0, pinned: false, createdAt: 1,
    updatedAt: 1, deletedAt: null, ...fields});
  const text = JSON.stringify({schema_version: 1, exported_at:
    new Date(0).toISOString(), user_id: 1, user_name: 'tester',
  kind: 'sync', pages: [], folders: [
    entry({id: 'folder-live', name: 'Live', mergedInto: 'folder-x'}),
    entry({id: 'folder-gone', name: '', deletedAt: 1,
      mergedInto: 'folder-live'}),
    entry({id: 'folder-blank', name: '\u200b \u200e\u3164'}),
    entry({id: 'folder-blank-gone', name: '\u200b', deletedAt: 1}),
  ]});
  const parsed = plain(fn('parseImport')(text, {id: 1, name: 'tester'},
      Date.now()));
  assert.equal(parsed.mode, 'sync');
  assert.deepEqual(parsed.folders.map((f) => [f.id, f.name, f.mergedInto]),
      [['folder-live', 'Live', undefined],
        ['folder-gone', '', 'folder-live'],
        ['folder-blank-gone', '', undefined]]);
  assert.deepEqual(parsed.invalid, {folder: 1});
});

test('a page moved into a folder on one device and edited later on another ' +
    'keeps both (S7)', () => {
  const fn = script();
  const mine = page('page-0001', {folderId: 'folder-b1', folderAt: 5,
    sortOrder: -9000, updatedAt: 5});
  const theirs = entryOf(page('page-0001', {title: 'Edited', updatedAt: 7,
    sortOrder: 3000, pinned: true}));
  for (const [local, file] of [[[mine], [theirs]],
    [[{...theirs, userId: 1}], [entryOf(mine)]]]) {
    const plan = plain(fn('planSync')(1, local, file));
    const [record] = plan.puts.length ? plan.puts : local;
    assert.equal(record.title, 'Edited');
    assert.equal(record.folderId, 'folder-b1');
    assert.equal(record.folderAt, 5);
    assert.equal(record.sortOrder, -9000, 'its place in the folder');
    assert.equal(record.pinned, false, 'unpinned, as the move left it');
  }
});

test('a move within a folder made after another device\'s move into it ' +
    'stays, whichever device syncs first', () => {
  const fn = script();
  // Y moved the page into F at 200; Z, synced with Y, moved it within F
  // at 300; X, synced before both, has it in G and renamed it at 500.
  const z = page('page-0001', {folderId: 'folder-f', folderAt: 300,
    sortOrder: -5000, updatedAt: 300});
  const x = page('page-0001', {title: 'Renamed', folderId: 'folder-g',
    folderAt: 100, sortOrder: -1000, updatedAt: 500});
  for (const [mine, theirs] of [[z, x], [x, z]]) {
    const plan = plain(fn('planSync')(1, [mine], [entryOf(theirs)]));
    const [record] = plan.puts.length ? plan.puts : [mine];
    assert.equal(record.title, 'Renamed');
    assert.equal(record.folderId, 'folder-f');
    assert.equal(record.sortOrder, -5000, 'Z\'s move');
    assert.equal(record.folderAt, 300);
  }
});

test('a page moved out of a folder stays out, though the other side ' +
    'changed later', () => {
  const fn = script();
  const out = page('page-0001', {folderAt: 8, updatedAt: 8});
  const stale = entryOf(page('page-0001', {folderId: 'folder-b1',
    folderAt: 2, title: 'Later', updatedAt: 9}));
  const [record] = plain(fn('planSync')(1, [out], [stale])).puts;
  assert.equal(record.title, 'Later');
  assert.ok(!('folderId' in record));
  assert.equal(record.folderAt, 8);
});

test('the same folderAt leaves the page as the newer side has it, a move ' +
    'within the folder included', () => {
  const fn = script();
  const mine = page('page-0001', {folderId: 'folder-b1', folderAt: 5,
    sortOrder: 100, updatedAt: 5});
  const theirs = entryOf({...mine, sortOrder: -100, updatedAt: 6});
  const [record] = plain(fn('planSync')(1, [mine], [theirs])).puts;
  assert.equal(record.sortOrder, -100);
  assert.equal(record.folderId, 'folder-b1');
});

test('a file from before folders keeps each page\'s folder here (S3)', () => {
  const fn = script();
  const mine = page('page-0001', {folderId: 'folder-b1', folderAt: 5,
    updatedAt: 5});
  // 2.4.x edited the page later; its file knows no folders.
  const old = entryOf(page('page-0001', {title: 'Old device', updatedAt: 9}));
  const [record] = plain(fn('planSync')(1, [mine], [old], false)).puts;
  assert.equal(record.title, 'Old device');
  assert.equal(record.folderId, 'folder-b1');
  assert.equal(record.folderAt, 5);
  // A file that knows folders says the page is in none.
  const v2 = plain(fn('planSync')(1, [mine], [old], true)).puts;
  assert.equal(v2[0].folderId, 'folder-b1', 'folderAt 5 beats none at 0');
});

/**
 * A device of the random histories: its records and folders, merged by
 * the bundle's planners. `old` is a 2.4.x device: it knows no folders,
 * writes files without them, and stops at a file of a later version.
 */
function deviceOf(fn, {old = false} = {}) {
  let pages = [];
  let folders = [];
  const self = {
    old,
    stopped: false,
    get pages() {
      return pages;
    },
    get folders() {
      return folders;
    },
    file() {
      const list = [...pages].sort((a, b) => a.id < b.id ? -1 : 1)
          .map((r) => {
            const {userId: _u, type: _t, folderId, folderAt, ...rest} = r;
            return old ? rest : {...rest,
              ...(folderId === undefined ? {} : {folderId}),
              ...(folderAt === undefined ? {} : {folderAt})};
          });
      return old ? {version: 1, pages: list, folders: null} : {
        version: 2, pages: list,
        folders: [...folders].sort((a, b) => a.id < b.id ? -1 : 1)
            .map(({userId: _u, ...rest}) => rest)};
    },
    /** @return {?Object} The file to write, or null when it is the same. */
    read(file) {
      if (old && file && file.version > 1) {
        self.stopped = true;
        return null;
      }
      if (file) {
        const entries = old ? file.pages.map(
            ({folderId: _f, folderAt: _a, ...rest}) => rest) : file.pages;
        const plan = plain(fn('planSync')(1, pages, entries,
            file.folders !== null));
        const gone = new Set(plan.deletes);
        const put = new Map(plan.puts.map((r) => [r.id, r]));
        pages = [...pages.filter((r) => !gone.has(r.id) && !put.has(r.id)),
          ...plan.puts];
        if (!old) {
          folders = Object.values(
              planFolders(fn, 1, folders, file.folders).merged);
        }
        if (old) pages = pages.map(({folderId: _f, folderAt: _a, ...r}) => r);
      }
      check(self);
      const mine = self.file();
      return file && file.version === mine.version &&
        JSON.stringify(mine) === JSON.stringify(file) ? null : mine;
    },
  };
  return self;
}

function check(device) {
  const urls = device.pages.filter((r) => r.deletedAt === null)
      .map((r) => r.url);
  assert.equal(new Set(urls).size, urls.length, 'an address twice');
  const names = device.folders.filter((f) => f.deletedAt === null)
      .map((f) => f.name.toLowerCase());
  assert.equal(new Set(names).size, names.length, 'two live folders, a name');
}

test('random histories with folders settle on one list on every device, ' +
    'a 2.4.x device writing in between', () => {
  const fn = script();
  // mulberry32
  let seed = 20261205;
  const rand = () => {
    seed = (seed + 0x6D2B79F5) >>> 0;
    let x = seed;
    x = Math.imul(x ^ (x >>> 15), x | 1);
    x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
  const pick = (list) => list[Math.floor(rand() * list.length)];
  const NAMES = ['Art', 'art', 'Tags', 'Forum'];
  const stats = {merged: 0, unfiled: 0, oldWrites: 0, filed: 0};
  for (let round = 0; round < 150; round++) {
    let clock = 1000;
    const tick = () => (rand() < 0.1 ? clock : ++clock);
    let ids = 0;
    const newId = (prefix) => `${prefix}-${String(++ids).padStart(6, '0')}`;
    const devices = [deviceOf(fn), deviceOf(fn), deviceOf(fn),
      deviceOf(fn, {old: true})];
    let file = null;
    const write = (out) => {
      if (!out) return;
      if (out.version === 1) stats.oldWrites++;
      file = JSON.parse(JSON.stringify(out));
    };
    const liveFolders = (d) => d.folders.filter((f) => f.deletedAt === null);
    const livePages = (d) => d.pages.filter((r) => r.deletedAt === null);
    const top = (d) => Math.min(0, ...d.pages.map((r) => r.sortOrder),
        ...d.folders.map((f) => f.sortOrder)) - 1000;
    const ops = [
      (d) => { // save a page, into a folder or none
        const url = at(`/pools/${Math.floor(rand() * 6) + 1}`);
        const holder = d.pages.find((r) => r.url === url);
        if (holder && holder.deletedAt === null) return;
        const t = tick();
        const into = d.old ? undefined : pick([undefined,
          ...liveFolders(d).map((f) => f.id)]);
        const record = {id: holder?.id ?? newId('page'), userId: 1, url,
          title: `t${t}`, memo: '', type: 'pool', sortOrder: top(d),
          pinned: false, createdAt: t, updatedAt: t, deletedAt: null,
          ...(into ? {folderId: into} : {}),
          ...(!d.old && (into || holder) ? {folderAt: t} : {})};
        if (holder) d.pages.splice(d.pages.indexOf(holder), 1);
        d.pages.push(record);
      },
      (d) => { // edit a title
        const r = pick(livePages(d));
        if (r) Object.assign(r, {title: `t${clock}`, updatedAt: tick()});
      },
      (d) => { // remove a page
        const r = pick(livePages(d));
        if (r) {
          const t = tick();
          Object.assign(r, {deletedAt: t, updatedAt: t, memo: ''});
        }
      },
      (d) => { // move a page into a folder or out
        const r = pick(livePages(d));
        if (d.old || !r) return;
        const to = pick([undefined, ...liveFolders(d).map((f) => f.id)]);
        if (resolve(d.folders, r.folderId) === (to ?? null)) return;
        const t = tick();
        delete r.folderId;
        Object.assign(r, to ? {folderId: to} : {}, {folderAt: t,
          updatedAt: t, sortOrder: top(d), pinned: false});
      },
      (d) => { // reorder a page: its place (folderAt) on a new device
        const r = pick(livePages(d));
        if (!r) return;
        const t = tick();
        Object.assign(r, {sortOrder: top(d), updatedAt: t},
            d.old ? {} : {folderAt: t});
      },
      (d) => { // pin or unpin a page, the same
        const r = pick(livePages(d));
        if (!r) return;
        const t = tick();
        Object.assign(r, {pinned: !r.pinned, sortOrder: top(d),
          updatedAt: t}, d.old ? {} : {folderAt: t});
      },
      (d) => { // make a folder
        const name = pick(NAMES);
        if (d.old || liveFolders(d).some((f) =>
          f.name.toLowerCase() === name.toLowerCase())) return;
        const t = tick();
        d.folders.push(folder(newId('folder'), name, {sortOrder: top(d),
          createdAt: t, updatedAt: t}));
      },
      (d) => { // rename a folder
        const f = pick(liveFolders(d));
        const name = pick(NAMES);
        if (d.old || !f || liveFolders(d).some((g) => g.id !== f.id &&
          g.name.toLowerCase() === name.toLowerCase())) return;
        Object.assign(f, {name, updatedAt: tick()});
      },
      (d) => { // remove a folder with its pages
        const f = pick(liveFolders(d));
        if (d.old || !f) return;
        const t = tick();
        for (const r of livePages(d)) {
          if (resolve(d.folders, r.folderId) === f.id) {
            Object.assign(r, {deletedAt: t, updatedAt: t, memo: ''});
          }
        }
        Object.assign(f, {name: '', deletedAt: t, updatedAt: t});
      },
    ];
    const pending = new Map();
    for (let step = 0; step < 60; step++) {
      const d = pick(devices);
      if (pending.has(d)) {
        write(pending.get(d));
        pending.delete(d);
      } else if (rand() < 0.3) {
        // A read, and its write now or later: another device may write
        // in between, which a Gist write cannot refuse (E.0).
        const out = d.read(file);
        if (rand() < 0.6) write(out); else pending.set(d, out);
      } else {
        pick(ops)(d);
        check(d);
      }
    }
    for (const out of pending.values()) write(out);
    const fresh = devices.filter((d) => !d.old);
    let turns = 0;
    for (;;) {
      const before = JSON.stringify(file);
      for (const d of fresh) write(d.read(file));
      turns++;
      if (JSON.stringify(file) === before) break;
      assert.ok(turns < 8, `round ${round}: devices keep writing`);
    }
    const [first] = fresh;
    for (const d of fresh) {
      assert.deepEqual(d.file(), file, `round ${round}: ${fresh.indexOf(d)}`);
    }
    for (const r of livePages(first)) {
      const f = resolve(first.folders, r.folderId);
      if (r.folderId !== undefined && f === null) stats.unfiled++;
      if (f !== null) stats.filed++;
    }
    stats.merged += first.folders.filter((f) => f.mergedInto).length;
    // Once a file of version 2 is there, the 2.4.x device writes no more.
    const old = devices[3];
    assert.equal(old.read(file), null);
    assert.equal(old.stopped, true);
  }
  // The histories reach the cases the rules are for.
  assert.ok(stats.merged > 20, JSON.stringify(stats));
  assert.ok(stats.unfiled > 5, JSON.stringify(stats));
  assert.ok(stats.oldWrites > 20, JSON.stringify(stats));
  assert.ok(stats.filed > 30, JSON.stringify(stats));
});
