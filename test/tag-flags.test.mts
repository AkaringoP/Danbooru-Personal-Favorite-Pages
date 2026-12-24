/**
 * Tag memo flags on Danbooru's post edit form (A2.6, A2.7): the row before
 * the related tags, flags for the tags in the box that have memos, their
 * categories, and following the box as it changes. The form follows
 * danbooru/danbooru 70794d9 posts/partials/show/_edit.html.erb,
 * TagEditorComponent (with and without the colored tag input beta) and
 * related_tags/_container.html.erb; the edit dialog follows danbooru
 * 8ac3990's (a <dialog> on <body>; tag_editor_dialog.js TagEditorDialog
 * since 4189d92). The counter before 5ae5759
 * (tag_counter.js) is the `old` form.
 */
import {test, after} from 'node:test';
import assert from 'node:assert/strict';
import {
  SITE, danbooruBody, jsonResponse, loadScript, pageReady, seededDatabase,
  settle, waitFor,
} from './harness.mts';

/**
 * The post page's edit section, tags as given; hidden as a post page has
 * it until the Edit tab (posts/show.html.erb, danbooru/danbooru 03c4210).
 * `colored`: the colored tag input beta's box round the tag box, inside
 * `div.input` as since danbooru 80bc0c0, or round it (`'outside'`) before;
 * `old`: the counter and layout before 5ae5759.
 */
function editForm(tags, related = '', hidden = false,
    {colored = false, old = false} = {}) {
  const style = hidden ? ' style="display: none;"' : '';
  const textarea =
    `<textarea id="post_tag_string" name="post[tag_string]">${tags}</textarea>`;
  const inColored = (content) => `<div class="colored-tag-input">
  <div class="colored-tag-input-overlay" aria-hidden="true"></div>
  ${content}
 </div>`;
  const inInput = (content) =>
    `<div class="input text optional post_tag_string">${content}</div>`;
  const box = colored === 'outside' ? inColored(inInput(textarea)) :
    inInput(colored ? inColored(textarea) : textarea);
  const editor = old ? `
 <div class="flex justify-between">
  <span class="inline-flex"><label for="post_tag_string">Tags</label>
   <a id="open-edit-dialog" href="#">»</a></span>
  <span data-tag-counter data-for="#post_tag_string" class="text-muted text-sm">
   <span class="tag-count">0 / 20 tags</span></span>
 </div>
 ${box}` : `
<div class="tag-editor">
 <div class="flex justify-between">
  <span class="inline-flex gap-1 items-center">
   <label for="post_tag_string">Tags</label>
   <a id="open-edit-dialog" href="#">»</a></span>
  <span class="tag-count text-muted text-sm">0 / 20 tags</span>
 </div>
 ${box}
</div>`;
  return `<section id="edit"${style}><form id="form" class="simple_form"
 action="/posts/1" method="post">
<div class="input fixed-width-container">${editor}
</div>
<div class="input"><input type="submit" value="Submit"></div>
<div id="related-tags-container" class="related-tags fixed-width-container">
${related}</div>
</form></section>`;
}

const SAVED = [
  {url: '/wiki_pages/touhou', memo: 'series memo'},
  {url: '/wiki_pages/hakurei_reimu', memo: 'shrine maiden'},
  {url: '/wiki_pages/smile', memo: 'general memo'},
  {url: '/artists/10', memo: 'artist page memo'},
  {url: '/wiki_pages/zun', memo: 'wiki page memo'},
  {url: '/wiki_pages/no_memo', memo: ''},
  {url: '/wiki_pages/marisa', memo: 'not mine', userId: 2},
];

const opened = [];
after(async () => {
  await settle(20);
  for (const pfp of opened) pfp.close();
});

/**
 * A post page with the edit form; Danbooru answers artist 10 is "zun"
 * and categories for the tags it is asked about.
 */
async function postPage(tags, {related = '', saved = SAVED, fetch,
  reducedMotion = false, hidden = false, colored = false, old = false} = {}) {
  const indexedDB = await seededDatabase(saved);
  const pfp = loadScript({
    url: `${SITE}/posts/1`, indexedDB, reducedMotion,
    body: danbooruBody(editForm(tags, related, hidden, {colored, old})),
    fetch: fetch ?? (async (url) => url.startsWith('/artists.json') ?
      jsonResponse([{id: 10, name: 'zun'}]) :
      jsonResponse([{name: 'touhou', category: 3}, {name: 'smile', category: 0},
        {name: 'hakurei_reimu', category: 4}])),
  });
  opened.push(pfp);
  await pageReady(pfp);
  return pfp;
}

const flags = (pfp) => pfp.$$('#pfp-tag-flags .pfp-flag').map((flag) =>
  `${flag.dataset.tag}:${flag.dataset.category}` +
  (flag.querySelector('.pfp-flag-cap').textContent ?
    `x${flag.querySelector('.pfp-flag-cap').textContent}` : ''));

function typeTags(pfp, text) {
  const field = pfp.$('#post_tag_string');
  field.value = text;
  field.dispatchEvent(new pfp.window.Event('input', {bubbles: true}));
}

test('flags stand before the related tags, sorted, one per tag', async () => {
  const pfp = await postPage('1girl smile touhou zun hakurei_reimu no_memo ' +
      'marisa');
  await waitFor(() => flags(pfp).length === 4 &&
    !flags(pfp).some((f) => f.includes('unknown')));
  // Artist (zun, from the artist page), copyright, character, general.
  assert.deepEqual(flags(pfp),
      ['zun:1x2', 'touhou:3', 'hakurei_reimu:4', 'smile:0']);
  const row = pfp.$('#pfp-tag-flags');
  assert.equal(row.nextElementSibling.id, 'related-tags-container');
  assert.equal(row.hidden, false);
  const first = pfp.$('#pfp-tag-flags .pfp-flag');
  assert.equal(first.type, 'button');
  assert.equal(first.getAttribute('aria-label'), 'Memo for zun');
  assert.equal(first.querySelector('.pfp-flag-label').textContent, 'zun');
  assert.equal(pfp.$('[data-tag="hakurei_reimu"] .pfp-flag-label')
      .textContent, 'haku…');
});

test('categories come from the page before any lookup', async () => {
  const related = `<div class="tag-column"><ul>
<li class="tag-type-4" data-tag-name="smile"><a>smile</a></li></ul>
<a class="search-tag tag-type-3" data-tag-name="touhou">touhou</a></div>`;
  const pfp = await postPage('smile touhou hakurei_reimu', {related});
  await waitFor(() => flags(pfp).length === 3 &&
    !flags(pfp).some((f) => f.includes('unknown')));
  assert.deepEqual(flags(pfp),
      ['touhou:3', 'hakurei_reimu:4', 'smile:4'],
      'the page says smile is a character here');
  const asked = pfp.requests.filter((r) => r.startsWith('/tags.json'));
  assert.equal(asked.length, 1);
  assert.equal(new URL(asked[0], SITE).searchParams
      .get('search[name_space]'), 'hakurei_reimu');
});

test('a flag is neutral until its category is known', async () => {
  let answer;
  const pending = new Promise((resolve) => (answer = resolve));
  const pfp = await postPage('touhou', {
    saved: [{url: '/wiki_pages/touhou', memo: 'series memo'}],
    fetch: async () => {
      await pending;
      return jsonResponse([{name: 'touhou', category: 3}]);
    },
  });
  await waitFor(() => flags(pfp).length === 1);
  assert.deepEqual(flags(pfp), ['touhou:unknown']);
  answer();
  await waitFor(() => flags(pfp)[0] === 'touhou:3');
});

test('typing, related tags and silent changes all move the flags',
    async () => {
      const pfp = await postPage('touhou');
      await waitFor(() => flags(pfp).length === 1);

      typeTags(pfp, 'touhou smile');
      await waitFor(() => flags(pfp).length === 2);

      // A related tag: Danbooru sets the value and rewrites the counter,
      // with no native event.
      const field = pfp.$('#post_tag_string');
      field.value = 'touhou smile zun';
      pfp.$('.tag-count').textContent = '3 / 20 tags';
      await waitFor(() => flags(pfp).length === 3);

      // Neither: the once-a-second comparison catches it.
      field.value = 'touhou';
      await waitFor(() => flags(pfp).length === 1, 3000);
      assert.deepEqual(flags(pfp), ['touhou:3']);
    });

/**
 * Resolves just after the once-a-second comparison has read the tag box,
 * so a change made then is caught by it only a second later: a test that
 * sees the flags follow sooner shows something else told them.
 */
async function justAfterPoll(pfp) {
  const field = pfp.$('#post_tag_string');
  const {get, set} = Object.getOwnPropertyDescriptor(
      pfp.window.HTMLTextAreaElement.prototype, 'value');
  await new Promise((resolve) => {
    Object.defineProperty(field, 'value', {
      configurable: true,
      get() {
        delete field.value;
        resolve();
        return get.call(this);
      },
      set(text) {
        set.call(this, text);
      },
    });
  });
}

test('the counter tells the flags of a related tag', async () => {
  // tag_editor.js: setTagString sets the value and fires a jQuery-only
  // event; Alpine writes the new count into `.tag-count`.
  const pfp = await postPage('touhou');
  await waitFor(() => flags(pfp).length === 1);
  await justAfterPoll(pfp);
  pfp.$('#post_tag_string').value = 'touhou smile';
  pfp.$('.tag-editor .tag-count').textContent = '2 / 20 tags';
  await waitFor(() => flags(pfp).length === 2, 600);
});

test('the counter before 5ae5759 still tells the flags', async () => {
  const pfp = await postPage('touhou', {old: true});
  await waitFor(() => flags(pfp).length === 1);
  await justAfterPoll(pfp);
  pfp.$('#post_tag_string').value = 'touhou smile';
  pfp.$('[data-tag-counter] .tag-count').textContent = '2 / 20 tags';
  await waitFor(() => flags(pfp).length === 2, 600);
});

test('the colored tag input\'s overlay tells the flags of a swapped tag',
    async () => {
      // Autocomplete swaps a word for another with a jQuery-only input
      // event: the count stays, but colored_tag_input.js draws the
      // overlay again.
      const pfp = await postPage('touhou', {colored: true});
      await waitFor(() => flags(pfp).length === 1);
      await justAfterPoll(pfp);
      pfp.$('#post_tag_string').value = 'smile';
      const overlay = pfp.$('.colored-tag-input-overlay');
      overlay.replaceChildren(pfp.document.createTextNode('smile'));
      await waitFor(() => flags(pfp)[0] === 'smile:0', 600);
    });

test('no tags with memos: the row is hidden', async () => {
  const pfp = await postPage('1girl solo');
  await settle(50);
  assert.equal(pfp.$('#pfp-tag-flags').hidden, true);
  assert.equal(pfp.$$('#pfp-tag-flags .pfp-flag').length, 0);
});

test('a post page reads no memos until its edit form shows', async () => {
  // Danbooru puts the edit form, hidden, in every post page; reading the
  // list there cost every post page's view (final review R33).
  const pfp = await postPage('zun touhou', {hidden: true});
  await settle(50);
  assert.deepEqual(pfp.requests, [], 'no artist name asked for');
  assert.equal(pfp.$('#pfp-tag-flags').hidden, true);
  // The Edit tab: posts.js shows the section.
  pfp.$('#edit').style.display = '';
  await waitFor(() => flags(pfp).length === 2 &&
    !flags(pfp).some((f) => f.includes('unknown')));
  assert.deepEqual(flags(pfp), ['zun:1x2', 'touhou:3']);
  assert.equal(pfp.requests.filter((r) => r.startsWith('/artists.json'))
      .length, 1);
});

test('a memo saved meanwhile shows at once', async () => {
  const pfp = await postPage('1girl', {saved: []});
  await settle(50);
  assert.equal(pfp.$('#pfp-tag-flags').hidden, true);
  await pfp.probe('savePage')(1, {url: `${SITE}/wiki_pages/1girl`,
    title: '1girl', memo: 'one girl'});
  pfp.probe('notifyPagesChanged')();
  await waitFor(() => flags(pfp).length === 1);
  assert.equal(pfp.$('#pfp-tag-flags').hidden, false);
});

test('in the edit dialog the row sits between "Tags" and the box',
    async () => {
      const pfp = await postPage('touhou');
      await waitFor(() => flags(pfp).length === 1);
      const {document} = pfp;
      // dialog.js moves the <dialog> to <body>; opening moves the same form
      // node into its .dialog-content, closing gives it back.
      const dialog = document.createElement('dialog');
      dialog.id = 'edit-dialog';
      dialog.className = 'dialog-component';
      const content = document.createElement('div');
      content.className = 'dialog-content';
      dialog.append(content);
      document.body.append(dialog);
      await settle(20);
      content.append(document.getElementById('form'));
      dialog.setAttribute('open', '');
      await waitFor(() => pfp.$('#pfp-tag-flags').nextElementSibling ===
        pfp.$('div.post_tag_string'));
      assert.ok(pfp.$('#edit-dialog #pfp-tag-flags'));

      dialog.removeAttribute('open');
      document.getElementById('edit').append(document.getElementById('form'));
      await waitFor(() =>
        pfp.$('#pfp-tag-flags').nextElementSibling.id ===
          'related-tags-container');
    });

for (const colored of [true, 'outside']) {
  test('in the edit dialog the row stays out of the colored tag input' +
    (colored === 'outside' ? ' (before 80bc0c0)' : ''), async () => {
      // The tag box and the overlay each fill the colored tag input's box
      // (colored_tag_input.css, 80bc0c0); a row inside it, above the tag
      // box, would move the text and leave the colours behind.
      const pfp = await postPage('touhou', {colored});
      await waitFor(() => flags(pfp).length === 1);
      const {document} = pfp;
      const dialog = document.createElement('div');
      dialog.id = 'edit-dialog';
      dialog.append(document.getElementById('form'));
      document.body.append(dialog);
      await waitFor(() => pfp.$('#pfp-tag-flags').nextElementSibling ===
        pfp.$('.colored-tag-input'));
      assert.equal(pfp.$('.colored-tag-input #pfp-tag-flags'), null);
      assert.equal(pfp.$('#pfp-tag-flags').parentElement,
          pfp.$(colored === 'outside' ? '.tag-editor' : 'div.post_tag_string'));

      document.getElementById('edit').append(document.getElementById('form'));
      await waitFor(() => pfp.$('#pfp-tag-flags').nextElementSibling.id ===
        'related-tags-container');
    });
}

test('the row keeps its own display whatever is written on it', async () => {
  // Closing Danbooru's edit dialog ran jQuery's show() on what stood
  // before the tag box (posts.js close_edit_dialog, 03c4210; gone since
  // 5ae5759), which wrote display: block on a hidden row (final review
  // R22). Only rules marked
  // important win over that; jsdom does not apply them, so the rules are
  // checked here, and the outcome was checked in Chromium.
  const pfp = await postPage('touhou');
  await waitFor(() => flags(pfp).length === 1);
  const css = pfp.$('#pfp-style').textContent.replace(/\s+/g, ' ');
  assert.match(css, /\.pfp-tag-flags \{ display: grid !important;/);
  assert.match(css,
      /\.pfp-tag-flags\[hidden\] \{ display: none !important; \}/);
});

test('pressing a flag keeps the box focused and submits nothing',
    async () => {
      const pfp = await postPage('touhou');
      await waitFor(() => flags(pfp).length === 1);
      let submitted = false;
      pfp.$('#form').addEventListener('submit', (event) => {
        submitted = true;
        event.preventDefault();
      });
      const flag = pfp.$('#pfp-tag-flags .pfp-flag');
      const down = new pfp.window.MouseEvent('mousedown',
          {bubbles: true, cancelable: true});
      flag.dispatchEvent(down);
      assert.equal(down.defaultPrevented, true);
      flag.click();
      assert.equal(submitted, false);
    });

test('pages without a tag box get nothing', async () => {
  const pfp = loadScript({
    url: `${SITE}/posts?tags=touhou`,
    body: danbooruBody('<p>search</p>'),
  });
  opened.push(pfp);
  await pageReady(pfp);
  assert.equal(pfp.$('#pfp-tag-flags'), null);
  assert.equal(pfp.warnings.length, 0);
});

test('a post search\'s quick edit form gets nothing, quietly', async () => {
  // Every post search has a hidden quick edit form with a tag box and no
  // related tags (posts/index.html.erb, danbooru/danbooru 03c4210; final
  // review R31): it warned on every search.
  const pfp = loadScript({
    url: `${SITE}/posts?tags=touhou`,
    indexedDB: await seededDatabase(SAVED),
    body: danbooruBody('<div id="quick-edit-div" style="display: none;">' +
      '<h2>Edit</h2><form id="quick-edit-form" class="simple_form">' +
      '<div class="input text optional post_tag_string">' +
      '<label for="post_tag_string">Tags</label>' +
      '<textarea id="post_tag_string" name="post[tag_string]">touhou' +
      '</textarea></div></form></div>'),
  });
  opened.push(pfp);
  await pageReady(pfp);
  await settle(5);
  assert.equal(pfp.$('#pfp-tag-flags'), null);
  assert.deepEqual(pfp.warnings, []);
});

test('a tag box without the related tags warns and adds nothing',
    async () => {
      const pfp = loadScript({
        url: `${SITE}/posts/1`,
        body: danbooruBody('<form><textarea id="post_tag_string">touhou' +
          '</textarea></form>'),
      });
      opened.push(pfp);
      await pageReady(pfp);
      assert.equal(pfp.$('#pfp-tag-flags'), null);
      assert.ok(pfp.warnings.some((w) => /related-tags-container/.test(w)));
    });

test('flags that stay keep their place; new ones rise, gone ones sink',
    async () => {
      const pfp = await postPage('touhou smile');
      await waitFor(() => flags(pfp).length === 2);
      const touhou = pfp.$('[data-tag="touhou"]');
      const smile = pfp.$('[data-tag="smile"]');

      typeTags(pfp, 'touhou smile zun');
      await waitFor(() => pfp.$('[data-tag="zun"]'));
      assert.equal(pfp.$('[data-tag="touhou"]'), touhou, 'the same button');
      const zun = pfp.$('[data-tag="zun"]');
      assert.ok(!zun.classList.contains('pfp-flag-out'), 'risen');

      typeTags(pfp, 'zun smile');
      await waitFor(() => touhou.classList.contains('pfp-flag-leaving'));
      assert.ok(touhou.classList.contains('pfp-flag-out'));
      assert.equal(touhou.getAttribute('aria-hidden'), 'true');
      assert.equal(touhou.previousElementSibling, zun,
          'it sinks where it stood');
      assert.equal(touhou.nextElementSibling, smile);
      await waitFor(() => !touhou.isConnected);
    });

test('the row closes after its last flag, then is hidden', async () => {
  const pfp = await postPage('touhou');
  await waitFor(() => flags(pfp).length === 1);
  const row = pfp.$('#pfp-tag-flags');
  assert.ok(!row.classList.contains('pfp-empty'));
  typeTags(pfp, '1girl');
  await waitFor(() => row.classList.contains('pfp-empty'));
  assert.equal(row.hidden, false, 'still closing');
  await waitFor(() => row.hidden);
  typeTags(pfp, 'touhou');
  await waitFor(() => !row.hidden && !row.classList.contains('pfp-empty'));
});

test('with reduced motion nothing waits to go', async () => {
  const pfp = await postPage('touhou smile', {reducedMotion: true});
  await waitFor(() => flags(pfp).length === 2);
  const touhou = pfp.$('[data-tag="touhou"]');
  typeTags(pfp, 'smile');
  // Gone as soon as it is let go of, not after the 200ms sink.
  await waitFor(() => !touhou.isConnected ||
    touhou.classList.contains('pfp-flag-leaving'));
  await waitFor(() => !touhou.isConnected, 50);
  const row = pfp.$('#pfp-tag-flags');
  typeTags(pfp, '1girl');
  await waitFor(() => row.classList.contains('pfp-empty'));
  await waitFor(() => row.hidden, 50);
});
