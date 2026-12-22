// The same-origin Danbooru requests of the daily checks and the tag memo
// flags (Resolved 51, A2.4, feature B), and boot/document-start.ts's
// latest forum page: the only module that fetches, as the page does
// (pageFetch). Danbooru's search rules are from
// danbooru/danbooru 317f586 (the site ran 8980b0a, an ancestor, on
// 2026-12-03; unchanged at 03c4210, checked 2026-12-04):
// `search[id]=1,2` is RangeParser's list (QUERY_LIMIT at most; more is
// a 422 since danbooru 4948f7c, 2026-12-20, an empty list before; so is
// a value that reads as no number), `search[name_space]` is an exact
// match on names split at spaces (SEARCH_LIST_MAX at most; more is a
// 422), `only` trims the fields, and `limit` goes up to QUERY_LIMIT
// (POST_QUERY_LIMIT for posts).
import {QUERY_MAX_CHARS} from '../config';

/**
 * @param items
 * @param cost Characters an item adds to the address, counted as sent
 *     (queryLength).
 * @param most Items Danbooru takes in the list, or one page holds.
 * @return Groups whose cost stays under QUERY_MAX_CHARS, of at most
 *     `most` items each, in the items' order.
 */
export function batches<T>(
  items: readonly T[],
  cost: (item: T) => number,
  most: number,
): T[][] {
  const out: T[][] = [];
  let size = 0;
  for (const item of items) {
    const itemCost = cost(item);
    const batch = out[out.length - 1];
    if (batch && size + itemCost <= QUERY_MAX_CHARS && batch.length < most) {
      batch.push(item);
      size += itemCost;
    } else {
      out.push([item]);
      size = itemCost;
    }
  }
  return out;
}

/** The page's own window, as the manager hands it over. */
interface PageWindow {
  fetch: typeof fetch;
  JSON: JSON;
}

// The manager's names for the page's window and, in a Firefox content
// script, the page's own fetch; either may be missing, so each is read
// through typeof.
declare const unsafeWindow: unknown;
declare const content: unknown;

/**
 * @return The fetch that sends a request as the page does. In Firefox a
 *     userscript's own fetch goes out as the extension, and Danbooru's
 *     session cookie (SameSite=Lax; config/initializers/session_store.rb,
 *     danbooru 863ec6c) does not go with it, so Danbooru answers as to a
 *     visitor who is not logged in: every saved forum topic unread, two
 *     tags a search at most, Gold topics hidden (MistypedTagFixer found
 *     it on Tampermonkey for Firefox for Android, 2026-12-07; v2.6.4).
 *     The page's own fetch where the manager hands the page's window over
 *     (that Tampermonkey has no `content`), then `content.fetch`, then
 *     the script's own, as in jsdom and a manager that runs scripts in
 *     the page.
 */
function pageFetch(): (url: string, init: RequestInit) => Promise<Response> {
  const page =
    typeof unsafeWindow === 'object' && unsafeWindow
      ? (unsafeWindow as PageWindow)
      : null;
  if (
    page &&
    (page as unknown) !== window &&
    typeof page.fetch === 'function'
  ) {
    // The request made of the page's own JSON: Firefox lets the page read
    // no object of a userscript's.
    return (url, init) =>
      page.fetch(url, page.JSON.parse(JSON.stringify(init)) as RequestInit);
  }
  if (typeof content === 'object' && content) {
    const own = (content as {fetch?: unknown}).fetch;
    if (typeof own === 'function') {
      return (own as typeof fetch).bind(content) as typeof fetch;
    }
  }
  return fetch;
}

/**
 * @param path A path on Danbooru, with its query.
 * @return The JSON answer, read in the script's own realm (the page's
 *     objects are its own; its text is a plain string).
 * @throws On an HTTP error or an answer that is not JSON.
 */
export async function getJson(path: string): Promise<unknown> {
  const response = await pageFetch()(path, {
    credentials: 'same-origin',
    headers: {Accept: 'application/json'},
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return JSON.parse(await response.text()) as unknown;
}

/**
 * @param path With its query.
 * @return The rows of a JSON list answer.
 * @throws On an HTTP error or an answer that is not a list.
 */
export async function getRows(path: string): Promise<unknown[]> {
  const rows = await getJson(path);
  if (!Array.isArray(rows)) throw new Error('unexpected response');
  return rows;
}
