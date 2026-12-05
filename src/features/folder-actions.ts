// What is done to folders and to the pages in them from the list page
// (feature F, F.5b): Move to folder… and its window (F-16), a folder's
// Rename and Remove (F-9), each with a toast that says what happened and,
// for a move or a removal, Undo.
import {
  FOLDER_GONE_ERROR,
  FOLDER_LIMIT,
  FOLDER_NAME_MAX,
  FOLDER_PICK_FILTER_FROM,
  LOG_PREFIX,
} from '../config';
import {
  type ActiveFolder,
  cleanFolderName,
  type FolderRecord,
  folderNameKey,
  foldersInOrder,
} from '../model/folder';
import type {UserId} from '../model/user';
import {notifyPagesChanged} from '../registry';
import {
  createFolder,
  type EntriesRemoval,
  type FolderRemoval,
  type MoveTarget,
  movePages,
  type PageMove,
  removeEntries,
  removeFolder,
  renameFolder,
  restoreEntries,
  restoreFolder,
  undoMove,
} from '../storage/folders';
import {noteRecentFolder} from '../storage/settings';
import {askToConfirm} from '../ui/confirm';
import {describeError, isMobileLayout, makeElement} from '../ui/dom';
import {makeIcon} from '../ui/icons';
import {openModal} from '../ui/modal';
import {countOf} from '../ui/text';
import {showToast} from '../ui/toast';
import {makeCounter, makeField} from './save-dialog';

/** The picker's choice for no folder, and for a new one. */
const NO_FOLDER = '';
const NEW_FOLDER = 'new folder';

/**
 * Move to folder… (F-16): a window that offers no folder, the account's
 * folders in the list's order and New folder…, whose name is typed in the
 * window and made only when Move is pressed, in the move's transaction.
 * The move then says where the pages went, with Undo.
 * @param spec `ids` the pages, in the order they are to stand; `folders`
 *     the account's folders, removed ones included; `from` the folder they
 *     are all in (null for none), not offered, or undefined when they are
 *     not all in one; `what` names them under the heading.
 * @return Whether anything moved; false when the window closed without a
 *     move, or did not open (another window is open).
 */
export function moveToFolder({
  userId,
  ids,
  folders,
  from,
  what,
}: {
  userId: UserId;
  ids: readonly string[];
  folders: readonly FolderRecord[];
  from: string | null | undefined;
  what: string;
}): Promise<boolean> {
  return new Promise(resolve => {
    let moved = false;
    let busy = false;
    let pickedByKey = false;
    const live = foldersInOrder(folders);
    const nameKeys = new Map(
      live.map(folder => [folder.id, folderNameKey(folder.name)]),
    );
    const error = makeElement('p', {
      className: 'pfp-form-error',
      role: 'alert',
    });
    error.hidden = true;
    const nameInput = makeElement('input', {
      type: 'text',
      name: 'folderName',
      maxlength: FOLDER_NAME_MAX,
      autocomplete: 'off',
      oninput: onNameInput,
    });
    // A name a folder has already: the pages go into that one (F-8).
    const note = makeElement('p', {
      className: 'pfp-field-note pfp-folder-note',
      'aria-live': 'polite',
      hidden: true,
    });
    const nameField = makeField(
      'label',
      'New folder name',
      nameInput,
      makeCounter(nameInput, FOLDER_NAME_MAX),
    );
    nameField.hidden = true;
    const choice = (value: string, label: (Node | string)[], here: boolean) =>
      makeElement(
        'label',
        {className: here ? 'pfp-check pfp-disabled' : 'pfp-check'},
        [
          makeElement('input', {
            type: 'radio',
            name: 'folder',
            value,
            disabled: here,
            onchange: onPick,
          }),
          makeElement('span', {className: 'pfp-pick-name'}, label),
          here
            ? makeElement('span', {className: 'pfp-pick-here', text: '(now)'})
            : null,
        ],
      );
    // Many folders: a field that leaves only those whose names hold what
    // is typed; No folder, New folder… and the folder picked stay (final
    // review FR4).
    const findInput =
      live.length > FOLDER_PICK_FILTER_FROM
        ? makeElement('input', {
            type: 'search',
            name: 'findFolder',
            className: 'pfp-folder-find',
            'aria-label': 'Find a folder',
            placeholder: 'Find a folder',
            autocomplete: 'off',
            oninput: () => findFolders(),
            onkeydown: (event: KeyboardEvent) => {
              // Enter takes the first folder found that can be picked, and
              // does not move; with nothing typed, or held down (the press
              // that opened the window), it changes nothing (review of
              // FR4).
              if (event.key !== 'Enter' || event.isComposing) return;
              event.preventDefault();
              if (event.repeat || !needle()) return;
              const first = folderRadios().find(
                radio => !radio.disabled && found(radio),
              );
              if (first) {
                pickedByKey = true;
                first.checked = true;
                onPick();
              }
            },
          })
        : null;
    const nothingFound = makeElement('p', {
      className: 'pfp-field-note',
      role: 'status',
      hidden: true,
    });
    const choices = makeElement(
      'div',
      {
        className: 'pfp-field pfp-folder-picks',
        role: 'radiogroup',
        'aria-label': 'Folder',
        onkeydown: () => (pickedByKey = true),
        onpointerdown: () => (pickedByKey = false),
      },
      [
        choice(NO_FOLDER, ['No folder (Unfiled)'], from === null),
        ...live.map(folder =>
          choice(
            folder.id,
            [
              makeIcon('folder'),
              makeElement('span', {dir: 'auto', text: folder.name}),
            ],
            from === folder.id,
          ),
        ),
        choice(NEW_FOLDER, ['New folder…'], false),
      ],
    );
    const primary = makeElement('button', {
      type: 'submit',
      className: 'button-primary',
      text: 'Move',
      disabled: true,
      onclick: (event: Event) => {
        event.preventDefault();
        void send();
      },
    });

    /** @return The folders' radios, not No folder's or New folder…'s. */
    function folderRadios(): HTMLInputElement[] {
      return [
        ...choices.querySelectorAll<HTMLInputElement>('input[type="radio"]'),
      ].filter(
        radio => radio.value !== NO_FOLDER && radio.value !== NEW_FOLDER,
      );
    }

    /** @return What is typed in the find field, as names are compared. */
    function needle(): string {
      return folderNameKey(findInput?.value.trim() ?? '');
    }

    /**
     * @param radio A folder's.
     * @return Whether its name holds what is typed in the field.
     */
    function found(radio: HTMLInputElement): boolean {
      const typed = needle();
      return !typed || (nameKeys.get(radio.value) ?? '').includes(typed);
    }

    function findFolders() {
      let left = 0;
      let here = false;
      for (const radio of folderRadios()) {
        const match = found(radio);
        radio.closest('label')!.hidden = !match && !radio.checked;
        // The folder the pages are in now is shown, but cannot be picked.
        if (match && radio.disabled) here = true;
        else if (match) left++;
      }
      // Said also while the folder picked, which stays, is not one found.
      const text = left
        ? ''
        : here
          ? 'No other folder has that name.'
          : 'No folder has that name.';
      if (nothingFound.textContent !== text) nothingFound.textContent = text;
      nothingFound.hidden = !text;
    }

    /**
     * Brings a line of the window into view above its button row, which
     * stays at the bottom over what scrolls under it (final review FR4:
     * the new folder's name, its note and errors opened under it).
     * @param line
     */
    function reveal(line: HTMLElement) {
      if (line.hidden || typeof line.scrollIntoView !== 'function') return;
      line.scrollIntoView({block: 'nearest'});
    }

    /** @return The radio picked, if any. */
    function picked(): HTMLInputElement | undefined {
      return [
        ...choices.querySelectorAll<HTMLInputElement>('input[type="radio"]'),
      ].find(radio => radio.checked);
    }

    function setError(message: string) {
      error.textContent = message;
      error.hidden = !message;
      reveal(error);
    }

    function onPick() {
      const naming = picked()?.value === NEW_FOLDER;
      nameField.hidden = !naming;
      primary.disabled = busy || !picked();
      onNameInput();
      if (naming && !pickedByKey) nameInput.focus();
      if (naming) reveal(nameField);
    }

    function onNameInput() {
      nameInput.removeAttribute('aria-invalid');
      setError('');
      const name = cleanFolderName(nameInput.value);
      const key = name && folderNameKey(name);
      const held =
        picked()?.value === NEW_FOLDER && key
          ? live.find(folder => folderNameKey(folder.name) === key)
          : undefined;
      note.textContent = held
        ? `You have a folder named "${held.name}": ` +
          `${ids.length === 1 ? 'it goes' : 'they go'} in there.`
        : '';
      note.hidden = !held;
      reveal(note);
    }

    async function send() {
      const radio = picked();
      if (busy || !radio) return;
      let target: MoveTarget;
      if (radio.value === NEW_FOLDER) {
        if (!cleanFolderName(nameInput.value)) {
          setError('Give the new folder a name.');
          nameInput.setAttribute('aria-invalid', 'true');
          nameInput.focus();
          return;
        }
        target = {name: nameInput.value};
      } else {
        target = radio.value === NO_FOLDER ? null : radio.value;
      }
      busy = true;
      primary.disabled = true;
      try {
        const move = await movePages(userId, ids, target);
        moved = move.pages.length > 0;
        if (moved) await noteRecent(userId, move);
        // The list is read again before whoever opened the window hears
        // it closed, so it can wait for the rows (final review FR25).
        close?.();
        showMoved(userId, move, ids.length);
        if (moved) notifyPagesChanged();
      } catch (err) {
        console.error(LOG_PREFIX, err);
        // A folder a sync removed while the window was open is not
        // offered again.
        if (err instanceof Error && err.message === FOLDER_GONE_ERROR) {
          radio.closest('label')?.remove();
        }
        setError(describeError(err));
        busy = false;
        primary.disabled = !picked();
      }
    }

    const close = openModal({
      heading: 'Move to folder',
      body: [
        makeElement('p', {className: 'pfp-move-what', text: what}),
        findInput,
        nothingFound,
        choices,
        nameField,
        note,
        error,
      ],
      buttons: [primary],
      onClose: () => resolve(moved),
      // The field first where there is one, but not on a phone, where
      // it would open the keyboard over the list.
      focus:
        (findInput && !isMobileLayout() ? findInput : null) ??
        choices.querySelector<HTMLElement>('input:not(:disabled)') ??
        undefined,
    });
    if (!close) resolve(false);
  });
}

/**
 * Moves pages dropped on a folder (F.5d), and says so as Move to folder…
 * does, with Undo.
 * @param userId
 * @param ids The pages, in the order they are to stand.
 * @param target A folder's id; null for none.
 * @return Whether anything moved; false also when the move failed, which
 *     a toast says.
 */
export async function movePagesShown(
  userId: UserId,
  ids: readonly string[],
  target: string | null,
): Promise<boolean> {
  try {
    const move = await movePages(userId, ids, target);
    showMoved(userId, move, ids.length);
    if (!move.pages.length) return false;
    await noteRecent(userId, move);
    notifyPagesChanged();
    return true;
  } catch (err) {
    console.error(LOG_PREFIX, err);
    showToast(describeError(err), {error: true});
    return false;
  }
}

/**
 * Puts the folder a move went into first among this browser's recent
 * folders (the strip a drag shows); failing that changes nothing else.
 * @param userId
 * @param move
 */
async function noteRecent(userId: UserId, move: PageMove): Promise<void> {
  if (!move.folder) return;
  try {
    await noteRecentFolder(userId, move.folder.id);
  } catch (err) {
    console.warn(LOG_PREFIX, 'recent folders not kept', err);
  }
}

/**
 * Says where a move put the pages, with Undo when any moved.
 * @param userId
 * @param move
 * @param asked How many pages were to move.
 */
function showMoved(userId: UserId, move: PageMove, asked: number): void {
  const where = move.folder ? move.folder.name : null;
  const moved = move.pages.length;
  if (!moved && move.found === 0) {
    // Removed meanwhile (another tab, a sync): the list catches up.
    showToast(
      asked === 1
        ? 'The page was removed meanwhile.'
        : 'The pages were removed meanwhile.',
    );
    notifyPagesChanged();
    return;
  }
  if (!moved) {
    const already = asked === 1 ? 'It is' : 'They are';
    showToast(
      where === null
        ? `${already} in no folder already.`
        : `${already} in "${where}" already.`,
    );
    return;
  }
  const what = moved === 1 ? '' : ` ${countOf(moved, 'saved page')}`;
  const message =
    where === null
      ? `Moved${what} out of ${moved === 1 ? 'its folder' : 'their folders'}.`
      : `Moved${what} to "${where}".`;
  showToast(message, {
    action: {label: 'Undo', run: () => void undoMoveShown(userId, move)},
  });
}

/**
 * Undo on a move's toast: puts the pages back and says how many went.
 * @param userId
 * @param move
 */
async function undoMoveShown(userId: UserId, move: PageMove): Promise<void> {
  const all = move.pages.length;
  try {
    const back = await undoMove(userId, move);
    if (back === all) {
      showToast('Moved back.');
    } else if (back) {
      showToast(
        `Moved back ${back.toLocaleString('en')} of ` +
          `${countOf(all, 'saved page')}; the others ` +
          'changed since they were moved.',
        {long: true},
      );
    } else {
      showToast(
        all === 1
          ? 'Could not undo: the page changed since it was moved.'
          : 'Could not undo: the pages changed since they were moved.',
        {error: true},
      );
    }
    notifyPagesChanged();
  } catch (err) {
    console.error(LOG_PREFIX, err);
    showToast(describeError(err), {error: true});
  }
}

/**
 * New folder (user request, 2026-12-05: a folder could only be made with
 * a page going into it): a window with a name field, which takes the name
 * as the save dialog takes a new folder's (F-8: no two live folders share
 * a name, letter case aside; FOLDER_LIMIT). The folder goes at the top of
 * the list, under the pinned ones, empty.
 * @param userId
 * @return The folder made, or null when the window closed without one or
 *     did not open (another window is open).
 */
export function newFolderAsked(userId: UserId): Promise<ActiveFolder | null> {
  return new Promise(resolve => {
    let made: ActiveFolder | null = null;
    let busy = false;
    const error = makeElement('p', {
      className: 'pfp-form-error',
      role: 'alert',
    });
    error.hidden = true;
    const input = makeElement('input', {
      type: 'text',
      name: 'name',
      maxlength: FOLDER_NAME_MAX,
      autocomplete: 'off',
      oninput: () => {
        input.removeAttribute('aria-invalid');
        error.textContent = '';
        error.hidden = true;
      },
    });
    const primary = makeElement('button', {
      type: 'submit',
      className: 'button-primary',
      text: 'Make',
      onclick: (event: Event) => {
        event.preventDefault();
        void send();
      },
    });

    async function send() {
      if (busy) return;
      busy = true;
      primary.disabled = true;
      try {
        made = await createFolder(userId, input.value);
        close?.();
        showToast(`Made the folder "${made.name}".`);
        notifyPagesChanged();
      } catch (err) {
        console.error(LOG_PREFIX, err);
        error.textContent = describeError(err);
        error.hidden = false;
        input.setAttribute('aria-invalid', 'true');
        input.focus();
        busy = false;
        primary.disabled = false;
      }
    }

    const close = openModal({
      heading: 'New folder',
      body: [
        makeField('label', 'Name', input, makeCounter(input, FOLDER_NAME_MAX)),
        error,
      ],
      buttons: [primary],
      onClose: () => resolve(made),
      focus: input,
    });
    if (!close) resolve(null);
  });
}

/**
 * Rename: a window with the folder's name, which takes the new one as the
 * save dialog takes a new folder's (F-8: no two live folders share a name,
 * letter case aside).
 * @param userId
 * @param folder
 * @return Whether the name changed.
 */
export function renameFolderAsked(
  userId: UserId,
  folder: ActiveFolder,
): Promise<boolean> {
  return new Promise(resolve => {
    let renamed = false;
    let busy = false;
    const error = makeElement('p', {
      className: 'pfp-form-error',
      role: 'alert',
    });
    error.hidden = true;
    const input = makeElement('input', {
      type: 'text',
      name: 'name',
      value: folder.name,
      maxlength: FOLDER_NAME_MAX,
      autocomplete: 'off',
      oninput: () => {
        input.removeAttribute('aria-invalid');
        error.textContent = '';
        error.hidden = true;
      },
    });
    const primary = makeElement('button', {
      type: 'submit',
      className: 'button-primary',
      text: 'Rename',
      onclick: (event: Event) => {
        event.preventDefault();
        void send();
      },
    });

    async function send() {
      if (busy) return;
      busy = true;
      primary.disabled = true;
      try {
        const stored = await renameFolder(userId, folder.id, input.value);
        renamed = stored.updatedAt !== folder.updatedAt;
        close?.();
        if (renamed) {
          showToast(`Renamed to "${stored.name}".`);
          notifyPagesChanged();
        }
      } catch (err) {
        console.error(LOG_PREFIX, err);
        error.textContent = describeError(err);
        error.hidden = false;
        input.setAttribute('aria-invalid', 'true');
        input.focus();
        busy = false;
        primary.disabled = false;
      }
    }

    const close = openModal({
      heading: 'Rename folder',
      body: [
        makeField('label', 'Name', input, makeCounter(input, FOLDER_NAME_MAX)),
        error,
      ],
      buttons: [primary],
      onClose: () => resolve(renamed),
      focus: input,
    });
    if (!close) {
      resolve(false);
      return;
    }
    input.select();
  });
}

/** The folders whose removal is being asked about or carried out. */
const removing = new Set<string>();

/**
 * Remove: asks always, an empty folder too, naming how many pages go with
 * it (F-9) as the list shows them when it is pressed, then removes the
 * folder and its pages, with Undo; the toast says how many went, which a
 * tab that has not heard of another's changes may not have shown (review
 * of FR16: reading the count from the database first held the question
 * back 0.3–0.4 s at 10,000 pages, and a double click asked twice).
 * @param userId
 * @param folder
 * @param pages How many saved pages the list has in it.
 * @return Whether it was removed; false also while it is being asked
 *     about already.
 */
export async function removeFolderAsked(
  userId: UserId,
  folder: ActiveFolder,
  pages: number,
): Promise<boolean> {
  if (removing.has(folder.id)) return false;
  removing.add(folder.id);
  try {
    return await removeAsked(userId, folder, pages);
  } finally {
    removing.delete(folder.id);
  }
}

/**
 * removeFolderAsked's question and removal.
 * @param userId
 * @param folder
 * @param pages
 * @return Whether it was removed.
 */
async function removeAsked(
  userId: UserId,
  folder: ActiveFolder,
  pages: number,
): Promise<boolean> {
  const {confirmed} = await askToConfirm({
    text: pages
      ? `Remove the folder "${folder.name}" and the ` +
        `${countOf(pages, 'saved page')} in it?`
      : `Remove the empty folder "${folder.name}"?`,
    confirm: 'Remove',
    danger: true,
  });
  if (!confirmed) return false;
  try {
    const removal = await removeFolder(userId, folder.id);
    const gone = removal.pages.length;
    showToast(
      gone
        ? `Removed the folder "${folder.name}" and ` +
            `${countOf(gone, 'saved page')}.`
        : `Removed the folder "${folder.name}".`,
      {
        action: {
          label: 'Undo',
          run: () => void undoRemovalShown(userId, removal),
        },
      },
    );
  } catch (err) {
    console.error(LOG_PREFIX, err);
    showToast(describeError(err), {error: true});
    notifyPagesChanged();
    return false;
  }
  notifyPagesChanged();
  return true;
}

/**
 * Remove selected with folders among the ticks (user request, 2026-12-05):
 * always asks, as a folder's Remove does, then removes the folders with
 * the pages in them and the other pages ticked in one go, with Undo.
 * @param userId
 * @param folders The folders ticked.
 * @param pageIds The pages ticked; one in a folder ticked goes with it.
 * @param counts How many pages the folders hold, how many others are
 *     ticked, and how many of those are on other list pages.
 * @return Whether it was removed.
 */
export async function removeEntriesAsked(
  userId: UserId,
  folders: readonly ActiveFolder[],
  pageIds: readonly string[],
  {
    inFolders,
    others,
    elsewhere,
  }: {
    inFolders: number;
    others: number;
    elsewhere: number;
  },
): Promise<boolean> {
  const pages = inFolders + others;
  const what =
    folders.length === 1
      ? `the folder "${folders[0].name}"`
      : countOf(folders.length, 'folder');
  const details = [
    inFolders && others
      ? `${inFolders.toLocaleString('en')} of them ${
          inFolders === 1 ? 'is' : 'are'
        } in the ${folders.length === 1 ? 'folder' : 'folders'}.`
      : '',
    elsewhere
      ? `${elsewhere.toLocaleString('en')} of the ticked ${
          elsewhere === 1 ? 'is' : 'are'
        } on other list pages.`
      : '',
  ].filter(Boolean);
  const {confirmed} = await askToConfirm({
    text: !pages
      ? folders.length === 1
        ? `Remove the empty folder "${folders[0].name}"?`
        : `Remove ${countOf(folders.length, 'empty folder')}?`
      : !others
        ? `Remove ${what} and the ` +
          `${countOf(pages, 'saved page')} in ${
            folders.length === 1 ? 'it' : 'them'
          }?`
        : `Remove ${what} and ` + `${countOf(pages, 'saved page')}?`,
    detail: details.length ? details.join(' ') : undefined,
    confirm: 'Remove',
    danger: true,
  });
  if (!confirmed) return false;
  try {
    const removal = await removeEntries(
      userId,
      folders.map(folder => folder.id),
      pageIds,
    );
    const goneFolders = removal.folders.length;
    const gonePages =
      removal.pages.pages.length +
      removal.folders.reduce((sum, each) => sum + each.pages.length, 0);
    // A folder another tab or a sync removed while the question was open
    // is passed over; the words say only what this removal took.
    const named = [
      goneFolders === 1
        ? `the folder "${removal.folders[0].folder.name}"`
        : goneFolders
          ? countOf(goneFolders, 'folder')
          : '',
      gonePages ? countOf(gonePages, 'saved page') : '',
    ].filter(Boolean);
    showToast(
      named.length
        ? `Removed ${named.join(' and ')}.`
        : 'Nothing to remove: they were removed meanwhile.',
      named.length
        ? {
            action: {
              label: 'Undo',
              run: () => void undoEntriesShown(userId, removal),
            },
          }
        : {},
    );
  } catch (err) {
    console.error(LOG_PREFIX, err);
    showToast(describeError(err), {error: true});
    notifyPagesChanged();
    return false;
  }
  notifyPagesChanged();
  return true;
}

/**
 * Undo on the toast of folders removed with other pages: each folder as
 * a folder's own Undo puts it back, then the other pages.
 * @param userId
 * @param removal
 */
async function undoEntriesShown(
  userId: UserId,
  removal: EntriesRemoval,
): Promise<void> {
  let answer: Awaited<ReturnType<typeof restoreEntries>>;
  try {
    // One transaction: all of it comes back, or none (a full list).
    answer = await restoreEntries(userId, removal);
  } catch (err) {
    console.error(LOG_PREFIX, err);
    showToast(describeError(err), {error: true});
    return;
  }
  const folders = answer.folders.filter(
    (back, i) => back.folder?.id === removal.folders[i].folder.id,
  ).length;
  const full = answer.folders.filter(back => back.full).length;
  const pages =
    answer.pages + answer.folders.reduce((sum, back) => sum + back.pages, 0);
  const allPages =
    removal.pages.pages.length +
    removal.folders.reduce((sum, each) => sum + each.pages.length, 0);
  const allFolders = removal.folders.length;
  if (!folders && !pages) {
    showToast('Could not undo: they changed since they were removed.', {
      error: true,
    });
    return;
  }
  const part = (back: number, all: number, noun: string) =>
    back === all
      ? countOf(all, noun)
      : `${back.toLocaleString('en')} of ${countOf(all, noun)}`;
  const named = [
    allFolders ? part(folders, allFolders, 'folder') : '',
    allPages ? part(pages, allPages, 'saved page') : '',
  ].filter(Boolean);
  // Folders that found no room (FOLDER_LIMIT) stayed removed; their
  // pages came back in no folder, as a single folder's Undo says.
  const noRoom = !full
    ? ''
    : ` You have ${FOLDER_LIMIT.toLocaleString('en')} folders, so ` +
      (full === 1
        ? 'one could not come back: its pages are in no folder.'
        : `${full.toLocaleString('en')} could not come back: their ` +
          'pages are in no folder.');
  const changed =
    folders + full === allFolders && pages === allPages
      ? ''
      : ' The others changed since they were removed.';
  showToast(`Put back ${named.join(' and ')}.${noRoom}${changed}`, {
    long: !!(noRoom || changed),
  });
  notifyPagesChanged();
}

/**
 * Undo on a folder removal's toast.
 * @param userId
 * @param removal
 */
async function undoRemovalShown(
  userId: UserId,
  removal: FolderRemoval,
): Promise<void> {
  const all = removal.pages.length;
  const name = removal.folder.name;
  try {
    const {folder, pages: back, full} = await restoreFolder(userId, removal);
    const some =
      back === all
        ? countOf(all, 'saved page')
        : `${back.toLocaleString('en')} of ${countOf(all, 'saved page')}`;
    const rest = back < all ? ' The others changed since.' : '';
    if (folder && folder.id === removal.folder.id) {
      showToast(
        !all
          ? `Put back the folder "${name}".`
          : back
            ? `Put back the folder "${name}" and ${some}.${rest}`
            : `Put back the folder "${name}". Its ` +
              `${countOf(all, 'saved page')} changed since it was removed.`,
        {long: rest !== ''},
      );
    } else if (folder && back) {
      showToast(
        `A folder named "${folder.name}" is there now: put back ${some} ` +
          `in it.${rest}`,
        {long: true},
      );
    } else if (full) {
      showToast(
        `You have ${FOLDER_LIMIT.toLocaleString('en')} folders, so "${name}" ` +
          'could not come back: ' +
          (back
            ? `put back ${some}, in no folder.${rest}`
            : 'nothing changed.'),
        {long: true, error: !back},
      );
    } else if (back) {
      showToast(
        `Put back ${some}, in no folder: the folder changed since it was ` +
          `removed.${rest}`,
        {long: true},
      );
    } else {
      showToast('Could not undo: the folder changed since it was removed.', {
        error: true,
      });
    }
    if (folder || back) notifyPagesChanged();
  } catch (err) {
    console.error(LOG_PREFIX, err);
    showToast(describeError(err), {error: true});
  }
}
