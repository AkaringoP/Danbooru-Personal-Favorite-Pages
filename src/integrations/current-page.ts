// The page being viewed and whether it can be saved (phase 2, T2.4 #11).
import {
  ERROR_ACTIONS,
  FORM_ACTIONS,
  SAVABLE_FORM_PATTERN,
  SCRIPT_PAGES,
} from '../config';
import {getCurrentUser} from '../model/user';
import {routedPath, sanitizeUrl} from '../model/url';
import type {UrlCheck} from '../model/url';
import {isHtmlDocument} from '../ui/dom';

/**
 * Whether the page being viewed can be saved, and its URL if so. Adds the
 * checks that only make sense for an open page (PLAN D13-5).
 */
export function checkCurrentPage(): UrlCheck {
  // JSON / XML documents have no Danbooru body attributes, so the account
  // cannot be confirmed there (PLAN D13). Tampermonkey on Whale does run
  // on them (measured), so this reason does reach the user.
  if (!isHtmlDocument()) {
    return {ok: false, reason: 'notHtml'};
  }
  if (!getCurrentUser()) return {ok: false, reason: 'loggedOut'};
  const checked = sanitizeUrl(location.href);
  if (!checked.ok) return checked;
  const {controller, action} = document.body.dataset;
  // A missing attribute matches no action; the Sets hold strings only.
  // A page another userscript draws over the 404 is the page it shows,
  // whether or not that script has drawn it yet (both start on
  // DOMContentLoaded, in the manager's order).
  if (
    controller === 'static' &&
    ERROR_ACTIONS.has(action as string) &&
    !isScriptPage(checked.url)
  ) {
    return {ok: false, reason: 'errorPage'};
  }
  if (
    FORM_ACTIONS.has(action as string) &&
    !SAVABLE_FORM_PATTERN.test(routedPath(new URL(checked.url).pathname))
  ) {
    return {ok: false, reason: 'form'};
  }
  return checked;
}

/**
 * Whether a URL is a page another userscript draws over Danbooru's 404.
 * @param url
 */
function isScriptPage(url: string): boolean {
  const {pathname, search} = new URL(url);
  return SCRIPT_PAGES.some(page => page.test(pathname + search));
}
