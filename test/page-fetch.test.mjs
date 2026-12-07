/**
 * Danbooru requests go as the page sends them (pageFetch, v2.6.4).
 *
 * In Firefox a userscript's own fetch goes out as the extension, so
 * Danbooru's session cookie (SameSite=Lax; danbooru/danbooru 863ec6c,
 * config/initializers/session_store.rb) stays behind and Danbooru answers
 * as to a visitor who is not logged in. The script takes the page's own
 * fetch from the window the manager hands over (`unsafeWindow`), else
 * `content.fetch`, else its own.
 */
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {SITE, jsonResponse, loadScript, waitFor} from './harness.mjs';

/**
 * A page window apart from the script's, as a manager's sandbox has one:
 * its own fetch and its own JSON, both recorded.
 * @param {*} answer What its fetch answers.
 * @return {!Object}
 */
function pageWindow(answer) {
  const calls = [];
  const parsed = [];
  return {
    calls,
    parsed,
    JSON: {
      parse(text) {
        const value = JSON.parse(text);
        parsed.push(value);
        return value;
      },
    },
    async fetch(url, init) {
      calls.push({url, init});
      return jsonResponse(answer);
    },
  };
}

test('requests go through the page\'s own fetch, with a request made ' +
    'of the page\'s JSON, when the manager hands the page over',
async () => {
  const page = pageWindow([{antecedent_name: 'a', consequent_name: 'b',
    consequent_tag: {category: 0}}]);
  const pfp = loadScript({
    fetch: async () => {
      throw new Error('the script\'s own fetch');
    },
    before: (window) => {
      window.unsafeWindow = page;
    },
  });
  const aliases = await pfp.probe('fetchAliases')(['a']);
  assert.deepEqual([...aliases.keys()], ['a'], 'the page\'s answer is read');
  assert.deepEqual(pfp.requests, [], 'the script\'s own fetch is not used');
  assert.equal(page.calls.length, 1);
  const [{url, init}] = page.calls;
  assert.match(url, /^\/tag_aliases\.json\?/);
  assert.equal(init.credentials, 'same-origin');
  assert.deepEqual(init.headers, {Accept: 'application/json'});
  assert.equal(page.parsed[0], init,
      'the request object is the one the page\'s JSON made');
});

test('without the page\'s window, content.fetch (Firefox\'s page fetch) ' +
    'sends them', async () => {
  const calls = [];
  const pfp = loadScript({
    fetch: async () => {
      throw new Error('the script\'s own fetch');
    },
    before: (window) => {
      window.content = {
        async fetch(url) {
          calls.push(url);
          return jsonResponse([]);
        },
      };
    },
  });
  await pfp.probe('fetchAliases')(['a']);
  assert.equal(calls.length, 1);
  assert.deepEqual(pfp.requests, []);
});

test('a manager whose page window is the script\'s own falls back to ' +
    'fetch', async () => {
  const pfp = loadScript({
    fetch: async () => jsonResponse([]),
    before: (window) => {
      window.unsafeWindow = window;
    },
  });
  await pfp.probe('fetchAliases')(['a']);
  assert.equal(pfp.requests.length, 1);
});

test('the latest forum page is asked for through the page too', async () => {
  const page = pageWindow({response_count: 45});
  const pfp = loadScript({
    url: `${SITE}/forum_topics/7?page=last`,
    before: (window) => {
      window.unsafeWindow = page;
    },
  });
  await waitFor(() => pfp.navigations.length > 0);
  assert.deepEqual(page.calls.map(({url}) => url),
      ['/forum_topics/7.json?only=response_count']);
  assert.deepEqual(pfp.requests, []);
  assert.equal(pfp.navigations[0].url, `${SITE}/forum_topics/7?page=3`);
});
