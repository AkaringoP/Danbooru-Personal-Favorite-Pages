// The list page's Export (phase 2, T2.4 #8; PLAN D10).
import {
  EXPORT_FILE_PREFIX,
  EXPORT_SCHEMA_VERSION,
  IMPORT_MAX_CHARS,
  LOG_PREFIX,
} from '../config';
import {byId, isActiveFolder, type FolderRecord} from '../model/folder';
import {localDate} from '../model/latest';
import {listOrder, sortPages} from '../model/order';
import {isActive, isPinned, isTagMemoOn, isWatched} from '../model/record';
import type {PageRecord} from '../model/record';
import {classify} from '../model/url';
import type {User} from '../model/user';
import {listAllFolders} from '../storage/folders';
import {listAllRecords} from '../storage/pages';
import {describeError, isOverlayOpen, makeElement} from '../ui/dom';
import {openModal} from '../ui/modal';
import {countOf} from '../ui/text';
import {showToast} from '../ui/toast';

/**
 * The export file (D10). Backup takes every record, removals
 * (tombstones) included, so another device can follow edits, moves and
 * removals. Pins travel too (Resolved 52), and so do the folders, removed
 * ones included, with each page's folder (feature F). `type` is
 * informative: an import works it out again from the URL.
 * Share takes the saved pages alone, in the list's order (each folder's
 * pages where the folder stands, feature F), each an address and a title,
 * memos only on request: no ids, places, pins, times, folders or account
 * id (final review R12; F-7), which another user's Add has no use for and
 * which would help anyone write a file that changes this account's list.
 * @param user
 * @param records Every record of the account.
 * @param options `kind` is 'sync' or 'share'; `includeMemos` matters for
 *     Share only; `only` takes just these pages, in this order (Export
 *     selected…, F-15).
 * @param folders Every folder of the account.
 */
export function exportData(
  user: User,
  records: PageRecord[],
  {
    kind,
    includeMemos,
    only,
  }: {kind: string; includeMemos: boolean; only?: readonly string[]},
  folders: readonly FolderRecord[] = [],
) {
  if (kind !== 'sync') {
    const active = records.filter(isActive);
    const byPage = byId(active);
    const shared = only
      ? only.flatMap(id => byPage.get(id) ?? [])
      : listOrder(active, byId(folders));
    return {
      schema_version: EXPORT_SCHEMA_VERSION,
      exported_at: new Date().toISOString(),
      user_name: user.name,
      kind,
      pages: shared.map(record => ({
        url: record.url,
        title: record.title,
        ...(includeMemos ? {memo: record.memo} : {}),
      })),
    };
  }
  // Saved pages by place, then the removals.
  const saved = sortPages(records.filter(isActive), 'custom', 'asc');
  const taken = [...saved, ...records.filter(record => !isActive(record))];
  return {
    schema_version: EXPORT_SCHEMA_VERSION,
    exported_at: new Date().toISOString(),
    user_id: user.id,
    user_name: user.name,
    kind,
    pages: taken.map(record => ({
      id: record.id,
      url: record.url,
      title: record.title,
      memo: record.memo,
      type: classify(record.url),
      sortOrder: record.sortOrder,
      pinned: isPinned(record),
      // Always written, so a file from after A2 says on as well as off.
      tagMemo: isTagMemoOn(record),
      // Always written too; Add ignores it, Sync takes the newer side.
      watch: isWatched(record),
      // Only when the record has them: a page never filed reads as in no
      // folder from a file that has `folders` (F-13).
      ...(record.folderId === undefined ? {} : {folderId: record.folderId}),
      ...(record.folderAt === undefined ? {} : {folderAt: record.folderAt}),
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
      deletedAt: record.deletedAt,
    })),
    // Always written, empty or not: a file without it is from before
    // folders, and the device that reads it keeps its own (F.1).
    folders: [
      ...[...folders.filter(isActiveFolder)].sort(
        (a, b) => a.sortOrder - b.sortOrder,
      ),
      ...folders.filter(folder => !isActiveFolder(folder)),
    ].map(folder => ({
      id: folder.id,
      name: folder.name,
      sortOrder: folder.sortOrder,
      pinned: isPinned(folder),
      createdAt: folder.createdAt,
      updatedAt: folder.updatedAt,
      deletedAt: folder.deletedAt,
      ...(folder.mergedInto === undefined
        ? {}
        : {mergedInto: folder.mergedInto}),
    })),
  };
}

/**
 * Letters and digits of any script stay in the name, so a Korean or
 * Japanese account name is not lost to underscores. Everything else
 * (spaces, dots, characters Windows refuses in file names) becomes `_`.
 * @param user
 * @param kind 'sync' or 'share'.
 * @return e.g. danbooru-favorite-pages-AkaringoP-20261101.json
 */
export function exportFileName(user: {name: string}, kind: string): string {
  const name = user.name.replace(/[^\p{L}\p{M}\p{N}_-]+/gu, '_') || 'user';
  const date = localDate(0).replace(/-/g, '');
  const share = kind === 'share' ? '-share' : '';
  return `${EXPORT_FILE_PREFIX}-${name}-${date}${share}.json`;
}

/**
 * The list page's Export (D10): what to take, then how to hand it over —
 * a file download, or the clipboard for pasting into Import on another
 * device. The file is built inside the button press, which the clipboard
 * needs to be allowed. (No system share sheet: user decision, 2026-11-01.)
 * With `only`, Export selected… (F-15): those pages as Share takes them,
 * memos on request; Backup means the whole list, so it is not offered.
 * @param user
 * @param options `only` the selected pages, in the list's order.
 */
/**
 * @param data What exportData answered.
 * @return The file's text: one value a line, to be read, while that fits
 *     what Import reads (IMPORT_MAX_CHARS); else on one line, which takes
 *     a list of 10,000 pages about a third less (worst-case check,
 *     2026-12-05).
 */
export function exportText(data: ReturnType<typeof exportData>): string {
  const spaced = JSON.stringify(data, null, 1);
  return spaced.length <= IMPORT_MAX_CHARS ? spaced : JSON.stringify(data);
}

/**
 * @param records
 * @param folders
 * @return Whether an export of these is sure to fit IMPORT_MAX_CHARS on
 *     one line, without building it: every text written twice over (JSON
 *     escapes a quote as two characters) and room for the other fields.
 */
function surelyFits(
  records: readonly PageRecord[],
  folders: readonly FolderRecord[],
): boolean {
  let bound = 0;
  for (const record of records) {
    bound +=
      2 * (record.url.length + record.title.length + record.memo.length) + 600;
  }
  for (const folder of folders) bound += 2 * folder.name.length + 300;
  return bound <= IMPORT_MAX_CHARS;
}

export async function openExportDialog(
  user: User,
  {only}: {only?: readonly string[]} = {},
): Promise<void> {
  if (isOverlayOpen()) return;
  let records: PageRecord[];
  let folders: FolderRecord[];
  try {
    [records, folders] = await Promise.all([
      listAllRecords(user.id),
      listAllFolders(user.id),
    ]);
  } catch (err) {
    console.error(LOG_PREFIX, err);
    showToast(describeError(err), {error: true});
    return;
  }
  const active = records.filter(isActive);
  const removed = records.length - active.length;
  const live = new Set(active.map(record => record.id));
  const picked = only?.filter(id => live.has(id));
  const option = (value: string, label: string, hint: string) =>
    makeElement(
      'label',
      {
        className: 'pfp-check pfp-choice',
      },
      [
        makeElement('input', {
          type: 'radio',
          name: 'kind',
          value,
          checked: value === 'sync',
          onchange: update,
        }),
        makeElement('span', {}, [
          makeElement('strong', {text: label}),
          makeElement('span', {className: 'pfp-choice-hint', text: hint}),
        ]),
      ],
    );
  const syncOption = option(
    'sync',
    'Backup',
    'Everything, with memos and removals: to keep a copy, or to carry ' +
      'the list to another device by hand.',
  );
  const shareOption = option(
    'share',
    'Share',
    'Addresses and titles of your saved pages: for another user.',
  );
  const memoBox = makeElement('input', {
    type: 'checkbox',
    name: 'memos',
    onchange: update,
  });
  const memoField = makeElement(
    'label',
    {
      className: picked ? 'pfp-check' : 'pfp-check pfp-choice-sub',
    },
    [memoBox, 'Include memos'],
  );
  const summary = makeElement('p', {className: 'pfp-export-summary'});
  // A file Import could not read back (user request, 2026-12-05, after
  // the worst-case check): it is still written, as a copy is better than
  // none, but the dialog says so first.
  const sizeWarning = makeElement('p', {
    className: 'pfp-export-warning',
    hidden: true,
  });
  const sizes = new Map<string, number>();
  const fits = surelyFits(records, folders);

  /** @return The one-line size of the export picked now. */
  function sizeNow(): number {
    const key = `${kind()} ${memoBox.checked}`;
    let size = sizes.get(key);
    if (size === undefined) {
      size = JSON.stringify(
        exportData(
          user,
          records,
          {kind: kind(), includeMemos: memoBox.checked, only: picked},
          folders,
        ),
      ).length;
      sizes.set(key, size);
    }
    return size;
  }
  const kind = () =>
    picked || shareOption.querySelector('input')!.checked ? 'share' : 'sync';

  /** @return Built now, for this press. */
  function build(): {name: string; json: string} {
    const data = exportData(
      user,
      records,
      {kind: kind(), includeMemos: memoBox.checked, only: picked},
      folders,
    );
    return {name: exportFileName(user, kind()), json: exportText(data)};
  }

  function download() {
    const {name, json} = build();
    const href = URL.createObjectURL(
      new Blob([json], {type: 'application/json'}),
    );
    const link = makeElement('a', {href, download: name, hidden: true});
    document.body.appendChild(link);
    link.click();
    link.remove();
    // Some browsers start the download only after the click returns.
    setTimeout(() => URL.revokeObjectURL(href), 10000);
    done('Downloaded.');
  }

  async function copy() {
    const {json} = build();
    try {
      await navigator.clipboard.writeText(json);
      done('Copied. Paste it into Import on the other device.');
    } catch (err) {
      console.error(LOG_PREFIX, err);
      showToast(`Could not copy: ${(err as Error).message || err}`, {
        error: true,
      });
    }
  }

  function done(message: string) {
    // Only reachable from buttons of the modal, which exists by then.
    close!();
    showToast(message, {long: true});
  }

  // Browser storage protection (D10, in place of a Settings window: user
  // decision, 2026-11-01). Low on disk space, Chromium and Firefox may
  // clear a site's data, this list with it; persisted storage is spared.
  // Asked for only on a press: Firefox shows a permission prompt, and
  // Chromium decides by how much the site is used.
  // Older browsers and the tests lack persisted(); the DOM typings
  // declare it always present, hence the cast.
  const storage =
    navigator.storage &&
    (navigator.storage.persisted as StorageManager['persisted'] | undefined)
      ? navigator.storage
      : null;
  const storageText = makeElement('span');
  const protectButton = makeElement('button', {
    type: 'button',
    className: 'pfp-link-button',
    text: 'Protect',
    hidden: true,
    onclick: protect,
  });
  const storageLine = makeElement(
    'p',
    {
      className: 'pfp-storage-line',
      hidden: true,
    },
    [storageText, ' ', protectButton],
  );

  /**
   * @param persisted
   * @param refused Whether a request was just turned down.
   */
  function showStorage(persisted: boolean, refused = false) {
    storageLine.hidden = false;
    protectButton.hidden = persisted;
    storageText.textContent = persisted
      ? 'Browser storage: protected. The browser will not clear this ' +
        'list to free up space.'
      : refused
        ? 'Browser storage: not protected. The browser said no for now ' +
          '(it may agree once the site is used more); an export keeps ' +
          'a copy either way.'
        : 'Browser storage: not protected. Low on disk space, the browser ' +
          'may clear this list.';
  }

  async function protect() {
    protectButton.disabled = true;
    try {
      const granted = await storage!.persist();
      showStorage(granted, !granted);
    } catch (err) {
      console.warn(LOG_PREFIX, 'storage protection failed', err);
      showStorage(false, true);
    } finally {
      protectButton.disabled = false;
    }
  }

  const actions = [
    makeElement('button', {
      type: 'button',
      className: 'button-primary',
      text: 'Download',
      onclick: download,
    }),
    makeElement('button', {type: 'button', text: 'Copy', onclick: copy}),
  ];

  function update() {
    const sharing = kind() === 'share';
    const shared = picked ? picked.length : active.length;
    memoField.hidden = !sharing;
    summary.textContent = sharing
      ? `${countOf(shared, 'saved page')}, ` +
        (memoBox.checked ? 'with memos.' : 'without memos.')
      : `${countOf(active.length, 'saved page')}` +
        (removed ? ` and ${countOf(removed, 'removal')}.` : '.');
    const empty = sharing ? !shared : !records.length;
    for (const button of actions) button.disabled = empty;
    const size = fits || empty ? 0 : sizeNow();
    sizeWarning.hidden = size <= IMPORT_MAX_CHARS;
    sizeWarning.textContent = sizeWarning.hidden
      ? ''
      : 'Too large to import again: Import reads at most 20 MB, and this ' +
        `is ${(size / 1024 / 1024).toFixed(1)} MB. Remove some pages or ` +
        'shorten long memos and addresses.';
  }

  const close = openModal({
    heading: picked ? 'Export selected' : 'Export Favorite Pages',
    body: picked
      ? [memoField, summary, sizeWarning]
      : [
          makeElement(
            'div',
            {
              className: 'pfp-field',
              role: 'radiogroup',
              'aria-label': 'What to export',
            },
            [syncOption, shareOption, memoField],
          ),
          summary,
          sizeWarning,
          storageLine,
        ],
    buttons: actions,
  });
  if (!close) return;
  update();
  if (storage && !picked) {
    storage.persisted().then(
      persisted => showStorage(persisted),
      err => console.warn(LOG_PREFIX, 'storage state unknown', err),
    );
  }
}
