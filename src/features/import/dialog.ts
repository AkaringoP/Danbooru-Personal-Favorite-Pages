// Import: the dialog and the drop zone (phase 2, T2.4 #7; PLAN D10).
import {
  ENTRY_LIMIT,
  FOLDER_LIMIT,
  IMPORT_ADD_CHUNK,
  IMPORT_FOLDER_NAME,
  IMPORT_LIST_MAX,
  IMPORT_PASTE_DELAY_MS,
  IMPORT_REASONS,
  LOG_PREFIX,
} from '../../config';
import {
  byId,
  type FolderRecord,
  folderResolver,
  isActiveFolder,
} from '../../model/folder';
import {isActive, PageRecord} from '../../model/record';
import {toSitePath} from '../../model/url';
import type {User} from '../../model/user';
import {notifyPagesChanged, overlays} from '../../registry';
import {listAllFolders} from '../../storage/folders';
import {listAllRecords} from '../../storage/pages';
import {dismissSyncHint, isSyncHintDismissed} from '../../storage/settings';
import {describeError, isOverlayOpen, makeElement} from '../../ui/dom';
import {makeIcon} from '../../ui/icons';
import {openModal} from '../../ui/modal';
import {countOf} from '../../ui/text';
import {showToast} from '../../ui/toast';
import {isSyncAllowed, syncTokenFor} from '../sync/connection';
import {openSyncDialog} from '../sync/onboarding';
import {applyImport, writableFolderEntries} from './apply';
import {parseImport, readImportFile, ReadImport} from './parse';
import type {FolderEntry} from './parse';
import {
  heldImportFolder,
  ImportPlan,
  planAdd,
  planSync,
  savedAfter,
  SyncPlan,
} from './plan';
import {
  folderChanges,
  type FolderPlan,
  foldersAfter,
  planFolders,
} from './plan-folders';

/** A line of a preview's item: text, or text with names in it. */
type Line = string | Array<Node | string>;

/** A file read as this account's Backup. */
type SyncRead = Extract<ReadImport, {mode: 'sync'}>;

/** @return The line's parts. */
const lineOf = (line: Line): Array<Node | string> =>
  typeof line === 'string' ? [line] : line;

/**
 * A name in a line of other text: its own direction, so a right-to-left
 * one does not turn "before → after" around (final review FR29).
 * @param name
 */
const bidi = (name: string): HTMLElement => makeElement('bdi', {text: name});

/**
 * Draws a preview's items a chunk at a time, `first` and then
 * IMPORT_ADD_CHUNK on each "Show N more", so every item can be seen
 * (final review R12: a Sync preview's first twenty could hide the rest)
 * and a long list is not drawn at once (R40).
 * @param list The `<ul>` to fill.
 * @param items
 * @param draw One item's `<li>`.
 * @param first How many to draw at once.
 */
function drawInChunks<T>(
  list: HTMLElement,
  items: readonly T[],
  draw: (item: T) => HTMLElement,
  first: number,
): void {
  let drawn = 0;
  const button = makeElement('button', {
    type: 'button',
    className: 'pfp-link-button',
    onclick: () => drawNext(IMPORT_ADD_CHUNK),
  });
  const more = makeElement('li', {className: 'pfp-import-more'}, [button]);
  const drawNext = (count: number) => {
    const next = items.slice(drawn, drawn + count);
    drawn += next.length;
    const left = items.length - drawn;
    // Before the button, which keeps the focus while more are left.
    if (more.isConnected) {
      more.before(...next.map(draw));
    } else {
      list.append(...next.map(draw));
    }
    if (!left) {
      more.remove();
      return;
    }
    button.textContent =
      `Show ${Math.min(left, IMPORT_ADD_CHUNK).toLocaleString('en')} ` +
      `more (${left.toLocaleString('en')} not shown)`;
    if (!more.isConnected) list.append(more);
  };
  drawNext(first);
}

/** Hands a file dropped on the page to the open Import dialog. */
let importFileHandler: ((file: File) => void) | null = null;

/**
 * @param invalid Count per reason.
 * @return e.g. " · 3 left out (other sites: 2, malformed: 1)".
 */
export function leftOutText(invalid: Record<string, number>): string {
  const parts = Object.entries(invalid).map(
    ([reason, n]) =>
      `${(IMPORT_REASONS as Record<string, string>)[reason] || reason}: ${n}`,
  );
  if (!parts.length) return '';
  const total = Object.values(invalid).reduce((sum, n) => sum + n, 0);
  return ` · ${total} left out (${parts.join(', ')})`;
}

/**
 * The list page's Import (D10): an exported file (Choose file, or one
 * dropped on the page) or the text Copy gave on another device, then a
 * preview of what it would do, and nothing written before Apply.
 * Everything the file says is shown as plain text.
 * @param {{id: number, name: string}} user
 * @param file A file dropped on the page.
 */
export function openImportDialog(user: User, file: File | null = null) {
  if (isOverlayOpen()) {
    // A file dropped over another window is not lost without a word
    // (Resolved 60).
    if (file && importFileHandler) {
      importFileHandler(file);
    } else if (file) {
      showToast('Close the open window first, then drop the file again.', {
        error: true,
      });
    }
    return;
  }
  let parsed: ReadImport | null = null;
  let local: PageRecord[] = [];
  let localFolders: FolderRecord[] = [];
  /** The file's folders Apply would write (writableFolderEntries). */
  let fileFolders: FolderEntry[] = [];
  // A Sync's plans for `parsed`, made once it is read (syncPlans).
  let planned: {
    of: SyncRead;
    pages: SyncPlan;
    folders: FolderPlan | null;
  } | null = null;
  // An Add's "Into the folder …" line, shown while a page is ticked.
  let intoLine: HTMLElement | null = null;
  let readSeq = 0;
  let pasteTimer: ReturnType<typeof setTimeout> | number = 0;
  let busy = false;
  /** URLs unticked in an Add preview. */
  const skip = new Set<string>();

  const fileInput = makeElement('input', {
    type: 'file',
    accept: '.json,application/json',
    hidden: true,
    onchange: () => {
      const [chosen] = fileInput.files as FileList;
      fileInput.value = '';
      if (chosen) void loadFile(chosen);
    },
  });
  const fileName = makeElement('span', {className: 'pfp-import-file'});
  const pasteBox = makeElement('textarea', {
    name: 'paste',
    rows: 3,
    spellcheck: 'false',
    autocomplete: 'off',
    'aria-label': 'Exported text',
    placeholder: 'Or paste the text copied with Export',
    oninput: () => {
      clearTimeout(pasteTimer);
      pasteTimer = setTimeout(() => {
        fileName.textContent = '';
        void read(pasteBox.value);
      }, IMPORT_PASTE_DELAY_MS);
    },
  });
  const errorLine = makeElement('p', {
    className: 'pfp-form-error',
    role: 'alert',
    hidden: true,
  });
  const preview = makeElement('div', {className: 'pfp-import-preview'});
  const countsLine = makeElement('p', {className: 'pfp-import-counts'});
  // Shown when the result would pass ENTRY_LIMIT (Resolved 53) or
  // FOLDER_LIMIT (feature F).
  const limitLine = makeElement('p', {
    className: 'pfp-import-warning',
    hidden: true,
  });
  const memoBox = makeElement('input', {
    type: 'checkbox',
    name: 'memos',
    checked: true,
    onchange: update,
  });
  // Importing this account's own Backup by hand is what sync does (feature
  // E, E.6): said with the preview until it is dismissed for the account.
  let hintDismissed = true;
  const syncHint = makeElement(
    'div',
    {className: 'pfp-sync-hint', role: 'note', hidden: true},
    [
      makeElement('p', {
        text:
          'Sync through GitHub keeps this list the same on your devices, ' +
          'with no exporting and importing.',
      }),
      makeElement('span', {className: 'pfp-sync-hint-buttons'}, [
        makeElement('button', {
          type: 'button',
          text: 'Turn on sync…',
          onclick: () => {
            overlays.dialogClose?.();
            openSyncDialog(user);
          },
        }),
        makeElement('button', {
          type: 'button',
          className: 'pfp-link-button',
          text: "Don't show again",
          onclick: () => {
            hintDismissed = true;
            syncHint.hidden = true;
            dismissSyncHint(user.id).catch(err =>
              console.warn(LOG_PREFIX, err),
            );
          },
        }),
      ]),
    ],
  );
  const showHint = () => {
    syncHint.hidden =
      hintDismissed ||
      parsed?.mode !== 'sync' ||
      !isSyncAllowed() ||
      Boolean(syncTokenFor(user.id));
  };
  isSyncHintDismissed(user.id).then(
    dismissed => {
      hintDismissed = dismissed;
      showHint();
    },
    err => console.warn(LOG_PREFIX, err),
  );
  const applyButton = makeElement('button', {
    type: 'button',
    className: 'button-primary',
    text: 'Apply',
    disabled: true,
    onclick: apply,
  });

  function setError(message: string) {
    errorLine.textContent = message;
    errorLine.hidden = !message;
  }

  /** @param chosen */
  async function loadFile(chosen: File) {
    clearTimeout(pasteTimer);
    pasteBox.value = '';
    fileName.textContent = chosen.name;
    const seq = ++readSeq;
    try {
      const text = await readImportFile(chosen);
      if (seq === readSeq) await read(text);
    } catch (err) {
      if (seq !== readSeq) return;
      parsed = null;
      setError((err as Error).message || String(err));
      show();
    }
  }

  /** @param text */
  async function read(text: string) {
    const seq = ++readSeq;
    parsed = null;
    skip.clear();
    const result = text.trim() ? parseImport(text, user) : null;
    if (result && result.ok) {
      try {
        [local, localFolders, fileFolders] = await Promise.all([
          listAllRecords(user.id),
          listAllFolders(user.id),
          result.mode === 'sync' && result.folders
            ? writableFolderEntries(user, result.folders)
            : [],
        ]);
      } catch (err) {
        if (seq !== readSeq) return;
        setError(describeError(err));
        show();
        return;
      }
    }
    if (seq !== readSeq) return;
    parsed = result && result.ok ? result : null;
    setError(result && !result.ok ? result.error : '');
    show();
  }

  /** @return The plan for what is shown, on the snapshot. */
  function plan(): ImportPlan {
    return parsed!.mode === 'sync'
      ? syncPlans(parsed as SyncRead).pages
      : planAdd(user.id, local, parsed!.pages, {
          includeMemos: memoBox.checked,
          skip,
          now: Date.now(),
          folders: localFolders,
        });
  }

  /**
   * What a Sync preview shows the folders do (feature F), or null for a
   * file from before folders, which leaves them as they are.
   */
  function folderPlan(): FolderPlan | null {
    return parsed?.mode === 'sync' ? syncPlans(parsed).folders : null;
  }

  /**
   * A Sync's plans, made once for the file as read: no tick changes them
   * (review of FR21: the preview made the plan of 5,000 pages three
   * times, 0.45 s more than once).
   * @param read
   * @return Its pages' plan and its folders', null for a file from
   *     before folders.
   */
  function syncPlans(read: SyncRead): {
    pages: SyncPlan;
    folders: FolderPlan | null;
  } {
    if (planned?.of !== read) {
      planned = {
        of: read,
        pages: planSync(user.id, local, read.pages, read.folders !== null),
        folders:
          read.folders !== null
            ? planFolders(user.id, localFolders, fileFolders)
            : null,
      };
    }
    return planned;
  }

  /**
   * @param folders An account's folders by id, before or after a merge.
   * @return The name of the live folder a page's folder id reads as, or
   *     null for none.
   */
  function folderNames(folders: ReadonlyMap<string, FolderRecord>) {
    const resolve = folderResolver(folders);
    return {
      resolve,
      of: (id: string | undefined): string | null => {
        const live = resolve(id);
        return live === null ? null : folders.get(live)!.name;
      },
    };
  }

  /**
   * What a Sync's folder records do to the pages whose own records it
   * leaves as they are (final review FR21): the folders it removes with
   * how many pages stay, in no folder, and the pages a removal merged
   * into another folder since takes there, from it or from no folder.
   * @param pages The plan of the pages.
   * @param folders The plan of the folders.
   */
  function folderEffects(pages: SyncPlan, folders: FolderPlan) {
    const before = byId(localFolders);
    const was = folderResolver(before);
    const will = folderResolver(folders.merged);
    // The pages as the merge leaves them.
    const after = new Map(local.map(record => [record.id, record]));
    for (const id of pages.deletes) after.delete(id);
    const written = new Set<string>();
    for (const record of pages.puts) {
      after.set(record.id, record);
      written.add(record.id);
    }
    // The live folders here that go: removed, or merged into another.
    const gone = new Map<string, {name: string; staying: number}>();
    const joined = new Set<string>();
    for (const folder of localFolders) {
      if (!isActiveFolder(folder)) continue;
      const to = will(folder.id);
      if (to === null) gone.set(folder.id, {name: folder.name, staying: 0});
      else if (to !== folder.id) joined.add(folder.id);
    }
    const moved: Array<{title: string; from: string; to: string}> = [];
    for (const page of local) {
      const now = after.get(page.id);
      if (!isActive(page) || !now || !isActive(now)) continue;
      const from = was(page.folderId);
      const to = will(now.folderId);
      if (from === to) continue;
      // From no folder too: its record names a folder removed here that
      // the file has merged into another since (review of FR21).
      const leaving = from === null ? undefined : gone.get(from);
      if (leaving) {
        if (to === null) leaving.staying++;
      } else if (
        (from === null || !joined.has(from)) &&
        !written.has(page.id)
      ) {
        moved.push({
          title: page.title,
          from: from === null ? 'no folder' : before.get(from)!.name,
          to: to === null ? 'no folder' : folders.merged.get(to)!.name,
        });
      }
    }
    return {removed: [...gone.values()], moved};
  }

  /**
   * A Sync preview's list: a heading with the count, then every page, a
   * title over an address, IMPORT_LIST_MAX at first (`drawInChunks`).
   * @param heading e.g. 'It adds'.
   * @param items
   * @param describe The title line and the address line of one item; a
   *     folder has its name only.
   * @param className For the heading.
   * @param noun What an item is, for the count.
   * @return Nothing when there are no items.
   */
  function changeList<T>(
    heading: string,
    items: T[],
    describe: (item: T) => [Line, Line?],
    className = '',
    noun = 'saved page',
  ): HTMLElement[] {
    if (!items.length) return [];
    const list = makeElement('ul', {className: 'pfp-import-changes'});
    drawInChunks(
      list,
      items,
      item => {
        const [title, address] = describe(item);
        return makeElement('li', {}, [
          makeElement('span', {}, lineOf(title)),
          ...(address === undefined
            ? []
            : [
                makeElement(
                  'span',
                  {className: 'pfp-import-item-url'},
                  lineOf(address),
                ),
              ]),
        ]);
      },
      IMPORT_LIST_MAX,
    );
    return [
      makeElement('p', {
        className,
        text: `${heading} ${countOf(items.length, noun)}:`,
      }),
      list,
    ];
  }

  /** Builds the preview for a newly read export. */
  function show() {
    intoLine = null;
    if (!parsed) {
      preview.replaceChildren();
      update();
      return;
    }
    const from = parsed.userName ? `@${parsed.userName}` : 'no name';
    const line = (text: string, className = '') =>
      makeElement('p', {className, text});
    const nodes = [];
    if (parsed.mode === 'sync') {
      // Sync mode here, so the plan lists the pages it touches.
      const {added, changed, removed} = syncPlans(parsed).pages;
      nodes.push(
        line(
          `From ${from}: a Backup of this ` +
            'account. It is merged into this list; the newer change wins.',
        ),
      );
      // The account id in a file can be typed by anyone: a different
      // name is worth a second look before anything is removed.
      if (
        parsed.userName &&
        parsed.userName.toLowerCase() !== user.name.toLowerCase()
      ) {
        nodes.push(
          line(
            `It names the account @${parsed.userName}, not ` +
              `@${user.name}. Apply only if you made this export.`,
            'pfp-import-warning',
          ),
        );
      }
      nodes.push(countsLine, limitLine, syncHint);
      // Every page it touches, by title and address (final review R12):
      // the account id in a file can be typed by anyone, so the counts
      // alone could hide a page sent somewhere else.
      // Where pages are and go, by folder name (final review FR21): the
      // folders here now, and as the merge leaves them.
      const folders = folderPlan();
      const was = folderNames(byId(localFolders));
      const will = folders ? folderNames(folders.merged) : was;
      const arrow = (a: string, b: string) => [bidi(a), ' → ', bidi(b)];
      nodes.push(
        ...changeList('It adds', added, page => {
          const into = will.of(page.folderId);
          return [
            page.title,
            into === null
              ? toSitePath(page.url)
              : [`${toSitePath(page.url)} · in `, bidi(into)],
          ];
        }),
        ...changeList('It changes', changed, ({before, after, fields}) => {
          const other = fields.filter(field => field !== 'folder');
          // Its folder id may change for one that reads as the same
          // folder (a merge): said only when the name does (review of
          // FR21).
          const was1 = was.of(before.folderId) ?? 'no folder';
          const will1 = will.of(after.folderId) ?? 'no folder';
          const moves =
            fields.includes('folder') && was1 !== will1
              ? arrow(was1, will1)
              : [];
          return [
            before.title === after.title
              ? after.title
              : arrow(before.title, after.title),
            [
              before.url === after.url
                ? toSitePath(after.url)
                : `${toSitePath(before.url)} → ${toSitePath(after.url)}`,
              ...(other.length ? [` · ${other.join(', ')}`] : []),
              ...(moves.length ? [' · folder: ', ...moves] : []),
            ],
          ];
        }),
        ...changeList(
          'It removes',
          removed,
          page => [page.title, toSitePath(page.url)],
          'pfp-import-warning',
        ),
      );
      if (folders) {
        const effects = folderEffects(syncPlans(parsed).pages, folders);
        nodes.push(
          ...changeList('It adds', folders.added, name => [name], '', 'folder'),
          ...changeList(
            'It renames',
            folders.renamed,
            ({before, after}) => [arrow(before, after)],
            '',
            'folder',
          ),
          ...changeList(
            'It merges',
            folders.joined,
            ({name, into}) => [arrow(name, into)],
            '',
            'folder',
          ),
          ...changeList(
            'It moves',
            folders.moved,
            name => [name],
            '',
            'folder',
          ),
          ...changeList(
            'It removes',
            effects.removed,
            ({name, staying}) =>
              staying
                ? [
                    name,
                    `${countOf(staying, 'saved page')} in it ` +
                      `${staying === 1 ? 'stays' : 'stay'}, in no folder`,
                  ]
                : [name],
            'pfp-import-warning',
            'folder',
          ),
          // Pages whose records do not change, moved by the folders'
          // own records: a removal merged into another folder since.
          ...changeList(
            'It moves into another folder',
            effects.moved,
            ({title, from, to}) => [title, arrow(from, to)],
          ),
        );
        // Kept to be passed on, and shown, so that a file of nothing but
        // removals does not go by unseen (final review FR2).
        if (folders.kept) {
          nodes.push(
            line(
              `It keeps the removal of ${countOf(folders.kept, 'folder')} ` +
                'this browser never had, to pass on.',
            ),
          );
        }
      }
    } else {
      nodes.push(
        line(
          `From ${from}: pages to add to your list. Nothing ` +
            'saved here changes.',
        ),
      );
      // Whoever's file it is, the pages go into one folder (F-7, F-14);
      // said only while there is something to add (final review FR21),
      // which update() follows as pages are ticked (its review).
      const held = heldImportFolder(localFolders);
      intoLine = makeElement('p', {className: 'pfp-import-into'}, [
        makeIcon('folder'),
        makeElement(
          'span',
          {},
          held
            ? ['Into the folder ', bidi(held.name)]
            : [`Into a new folder, ${IMPORT_FOLDER_NAME}`],
        ),
      ]);
      nodes.push(intoLine);
      nodes.push(countsLine, limitLine);
      const saved = new Set(local.filter(isActive).map(record => record.url));
      if (parsed.pages.some(page => page.memo && !saved.has(page.url))) {
        nodes.push(
          makeElement('label', {className: 'pfp-check'}, [
            memoBox,
            'Include memos',
          ]),
        );
      }
      const pages = parsed.pages;
      const tickOf = (page: (typeof pages)[number]) => {
        const already = saved.has(page.url);
        const tick = makeElement('input', {
          type: 'checkbox',
          checked: !already && !skip.has(page.url),
          disabled: already,
          onchange: () => {
            if (tick.checked) {
              skip.delete(page.url);
            } else {
              skip.add(page.url);
            }
            update();
          },
        });
        return makeElement('li', {}, [
          makeElement('label', {className: 'pfp-check pfp-import-item'}, [
            tick,
            makeElement('span', {}, [
              makeElement('span', {text: page.title}),
              makeElement('span', {
                className: 'pfp-import-item-url',
                text: already
                  ? `${toSitePath(page.url)} · saved`
                  : toSitePath(page.url),
              }),
            ]),
          ]),
        ]);
      };
      // The ticks a chunk at a time; a page not drawn yet stays ticked.
      const list = makeElement('ul', {className: 'pfp-import-list'});
      drawInChunks(list, pages, tickOf, IMPORT_ADD_CHUNK);
      // Every page at once, drawn or not (final review R52).
      const addable = pages.filter(page => !saved.has(page.url));
      const tickAll = (on: boolean) => {
        for (const {url} of addable) {
          if (on) {
            skip.delete(url);
          } else {
            skip.add(url);
          }
        }
        const boxes = list.querySelectorAll<HTMLInputElement>(
          'input[type="checkbox"]:not(:disabled)',
        );
        for (const box of boxes) box.checked = on;
        update();
      };
      const choice = (text: string, on: boolean) =>
        makeElement('button', {
          type: 'button',
          className: 'pfp-link-button',
          text,
          onclick: () => tickAll(on),
        });
      if (addable.length > 1) {
        nodes.push(
          makeElement('p', {className: 'pfp-import-select'}, [
            choice('Select all', true),
            ' · ',
            choice('Select none', false),
          ]),
        );
      }
      nodes.push(list);
    }
    preview.replaceChildren(...nodes);
    showHint();
    update();
  }

  /** Counts and Apply follow the ticks without rebuilding the list. */
  function update() {
    if (!parsed) {
      applyButton.disabled = true;
      return;
    }
    const pages = plan();
    const {counts} = pages;
    const folders = folderPlan();
    if (intoLine) intoLine.hidden = parsed.mode !== 'add' || !counts.added;
    const folderCount = folders ? folderChanges(folders) : 0;
    const parts =
      parsed.mode === 'sync'
        ? [
            [counts.added, 'new'],
            [counts.updated, 'updated'],
            [counts.removed, 'removed'],
            [counts.unchanged, 'unchanged'],
            [folderCount, folderCount === 1 ? 'folder' : 'folders'],
          ]
        : [
            [counts.added, 'to add'],
            [counts.already, 'already saved'],
          ];
    countsLine.textContent =
      parts
        .filter(([n], i) => n || i < 2)
        .map(([n, label]) => `${n} ${label}`)
        .join(' · ') + leftOutText(parsed.invalid);
    const changes =
      parsed.mode === 'sync'
        ? counts.added + counts.updated + counts.removed + folderCount
        : counts.added;
    const total = savedAfter(local, pages);
    const over = total > ENTRY_LIMIT;
    const limit = ENTRY_LIMIT.toLocaleString('en');
    const room = Math.max(0, ENTRY_LIMIT - local.filter(isActive).length);
    const folderTotal = folders ? foldersAfter(folders) : 0;
    // An Add makes the folder it goes into when there is none (F-14).
    const addFolderOver =
      parsed.mode === 'add' &&
      counts.added > 0 &&
      !heldImportFolder(localFolders) &&
      localFolders.filter(isActiveFolder).length >= FOLDER_LIMIT;
    // The removals past FOLDER_REMOVAL_KEEP are let go (planFolders), so
    // the records always fit (review of FR2).
    const foldersOver = folderTotal > FOLDER_LIMIT || addFolderOver;
    limitLine.textContent = over
      ? parsed.mode === 'sync'
        ? `This would make ${total.toLocaleString('en')} pages, over the ` +
          `limit of ${limit}. Remove some pages first.`
        : `Only ${countOf(room, 'more page')} fit (the limit is ${limit}). ` +
          'Untick some to go on.'
      : addFolderOver
        ? `The pages go into a new folder, ${IMPORT_FOLDER_NAME}, but ` +
          `you have ${FOLDER_LIMIT.toLocaleString('en')} folders, the ` +
          'limit. Remove a folder first.'
        : foldersOver
          ? `This would make ${folderTotal.toLocaleString('en')} folders, ` +
            `over the limit of ${FOLDER_LIMIT.toLocaleString('en')}. Remove ` +
            'some folders first.'
          : '';
    limitLine.hidden = !over && !foldersOver;
    applyButton.disabled = busy || changes === 0 || over || foldersOver;
  }

  async function apply() {
    if (!parsed || busy) return;
    busy = true;
    update();
    try {
      const counts = await applyImport(user, parsed, {
        includeMemos: memoBox.checked,
        skip,
      });
      // Apply is a button of the open dialog.
      close!();
      const {folders = 0} = counts;
      showToast(
        parsed.mode === 'sync'
          ? `Imported: ${counts.added} new, ${counts.updated} updated, ` +
              `${counts.removed} removed` +
              (folders ? `, ${countOf(folders, 'folder')} changed.` : '.')
          : await addedText(counts.added),
        {long: true},
      );
      notifyPagesChanged();
    } catch (err) {
      console.error(LOG_PREFIX, err);
      setError(describeError(err));
      busy = false;
      update();
    }
  }

  /**
   * @param added How many pages an Add put in.
   * @return What the toast says: where they went, the folder read again
   *     as Apply left it (another tab may have changed it since the
   *     preview).
   */
  async function addedText(added: number): Promise<string> {
    if (!added) return 'Nothing added: the pages are saved already.';
    const folders = await listAllFolders(user.id).catch(() => localFolders);
    const into = heldImportFolder(folders)?.name ?? IMPORT_FOLDER_NAME;
    return `Added ${countOf(added, 'saved page')} to "${into}".`;
  }

  const close = openModal({
    heading: 'Import Favorite Pages',
    body: [
      makeElement('div', {className: 'pfp-import-source'}, [
        makeElement('button', {
          type: 'button',
          text: 'Choose file…',
          onclick: () => fileInput.click(),
        }),
        fileName,
        fileInput,
      ]),
      pasteBox,
      errorLine,
      preview,
    ],
    buttons: [applyButton],
    onClose: () => {
      clearTimeout(pasteTimer);
      readSeq++;
      importFileHandler = null;
    },
  });
  if (!close) return;
  importFileHandler = loadFile;
  if (file) void loadFile(file);
}

/**
 * Dropping a file anywhere on the list page opens Import with it (D10).
 * Only drags that carry files show the drop overlay; the file goes
 * through the same checks as one chosen in the dialog.
 * @param {{id: number, name: string}} user
 */
export function initImportDrop(user: User) {
  const overlay = makeElement(
    'div',
    {
      className: 'pfp-drop-overlay',
      hidden: true,
      'aria-hidden': 'true',
    },
    [makeElement('p', {text: 'Drop the exported file to import it'})],
  );
  document.body.appendChild(overlay);
  let depth = 0;
  const carriesFiles = (event: DragEvent) =>
    Boolean(event.dataTransfer) &&
    // Boolean() has just said the transfer is there.
    [...event.dataTransfer!.types].includes('Files');
  window.addEventListener('dragenter', event => {
    if (!carriesFiles(event)) return;
    depth++;
    overlay.hidden = false;
  });
  window.addEventListener('dragleave', event => {
    if (!carriesFiles(event)) return;
    depth = Math.max(0, depth - 1);
    if (!depth) overlay.hidden = true;
  });
  window.addEventListener('dragover', event => {
    if (!carriesFiles(event)) return;
    event.preventDefault();
    // carriesFiles has just seen the transfer.
    event.dataTransfer!.dropEffect = 'copy';
  });
  window.addEventListener('drop', event => {
    if (!carriesFiles(event)) return;
    event.preventDefault();
    depth = 0;
    overlay.hidden = true;
    const [file] = event.dataTransfer!.files;
    if (file) openImportDialog(user, file);
  });
}
