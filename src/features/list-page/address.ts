// The list page's number in the address (phase 2, T2.4 #10; Resolved 30),
// and the folder on view (feature F, F-5: ?folder=, so Back goes to the
// top of the list).
import {LIST_PATH} from '../../config';

/** @return The list page number in the address (?page=), or 1. */
export function pageNumberFromUrl(): number {
  const value = Number(new URL(location.href).searchParams.get('page'));
  return Number.isSafeInteger(value) && value > 0 ? value : 1;
}

/**
 * @param pageNumber
 * @return The list address for that page; page 1 has no param.
 */
export function listPageHref(pageNumber: number): string {
  const url = new URL(location.href);
  if (pageNumber > 1) {
    url.searchParams.set('page', String(pageNumber));
  } else {
    url.searchParams.delete('page');
  }
  return url.pathname + url.search;
}

/** @return The folder id in the address (?folder=), or null. */
export function folderFromUrl(): string | null {
  return new URL(location.href).searchParams.get('folder') || null;
}

/**
 * @param folderId A folder on view; null for the top of the list.
 * @return The list's address there, at its first list page.
 */
export function folderHref(folderId: string | null): string {
  return folderId === null
    ? LIST_PATH
    : `${LIST_PATH}?${new URLSearchParams({folder: folderId})}`;
}
