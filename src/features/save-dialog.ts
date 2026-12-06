// The save dialog (phase 2, T2.4 #8; PLAN D4).
import {
  BACKDROP_GRACE_MS,
  DIALOG_ID,
  FOLDER_GONE_ERROR,
  FOLDER_NAME_EMPTY_ERROR,
  FOLDER_NAME_MAX,
  FOLDERS_FULL_ERROR,
  LOG_PREFIX,
  MEMO_MAX,
  REJECT_MESSAGES,
  TITLE_MAX,
  URL_CHECK_DELAY_MS,
} from '../config';
import {
  byId,
  cleanFolderName,
  folderNameKey,
  foldersInOrder,
  resolveFolder,
} from '../model/folder';
import type {FolderRecord} from '../model/folder';
import {isLatest, LATEST_LABELS, latestKind, withLatest} from '../model/latest';
import {isPinned, isTagMemoOn, isWatched} from '../model/record';
import type {PageRecord} from '../model/record';
import {classify, sanitizeUrl, toSitePath} from '../model/url';
import type {SanitizedUrl} from '../model/url';
import {getCurrentUser} from '../model/user';
import type {User} from '../model/user';
import {watchedNoun, watchProblem} from '../model/watch';
import {app, notifyPagesChanged, overlays} from '../registry';
import {listAllFolders} from '../storage/folders';
import {
  defaultSaveUrl,
  findSavedPage,
  getPageByUrl,
  removePages,
  savePage,
  updatePage,
} from '../storage/pages';
import {
  describeError,
  ensureStyles,
  fitToVisualViewport,
  hideOverlay,
  holdKeys,
  isOverlayOpen,
  isShown,
  keepTouches,
  makeElement,
  showOverlay,
  trapFocus,
} from '../ui/dom';
import {askToConfirm} from '../ui/confirm';
import {showToast} from '../ui/toast';
import {confirmRemoval, removedText, showRemoved} from './remove-page';
import {findArtistTwin, twinMessage} from './tag-memo/artist-twin';
import type {ArtistTwin} from './tag-memo/artist-twin';
import {tagFromSavedUrl} from './tag-memo/parse';

/** Set while a dialog is being prepared, so a double press opens one. */
let saveDialogPending = false;

/** The Folder choice of no folder. */
const NO_FOLDER = '';
/** The Folder choice that names a new folder: no folder id has a space. */
const NEW_FOLDER = 'new folder';

export function closeSaveDialog(): void {
  if (overlays.dialogClose) overlays.dialogClose();
}

/**
 * Opens the save dialog for `url`: edit mode when the account already has
 * it, otherwise a new entry. The URL is fixed by default, because every
 * entry point (hotkey, buttons, menus) is about one specific page; only the
 * list page's Add URL and edit actions pass `editable` (Resolved 20). An
 * empty `url` with `editable` gives the Add URL form (D5).
 * @param options
 *     `url` must already be sanitized; `title` and `memo` are suggestions
 *     for a new entry.
 */
export async function openSaveDialog({
  url = '',
  title = '',
  memo = '',
  editable = false,
  folderId = null,
  focus = 'title',
}: {
  url?: SanitizedUrl | '';
  title?: string;
  memo?: string;
  editable?: boolean;
  /**
   * The folder a new page starts in (the list page's New inside a
   * folder; final review FR7); an edit keeps the page's own.
   */
  folderId?: string | null;
  /**
   * The field the focus starts in: the memo for the memo band's Edit,
   * at its end (user request, 2026-12-05).
   */
  focus?: 'title' | 'memo';
} = {}): Promise<void> {
  const user = getCurrentUser();
  if (!user || saveDialogPending || isOverlayOpen()) return;
  if (!url && !editable) return;
  saveDialogPending = true;
  try {
    const [existing, folders] = await Promise.all([
      url ? findSavedPage(user.id, url) : null,
      listAllFolders(user.id),
    ]);
    if (!isOverlayOpen()) {
      renderSaveDialog(user, {
        url,
        title,
        memo,
        existing,
        editable,
        folders,
        folderId,
        focus,
      });
    }
  } catch (err) {
    console.error(LOG_PREFIX, err);
    showToast(describeError(err), {error: true});
  } finally {
    saveDialogPending = false;
  }
}

/**
 * @param tag 'label' around a form control, 'div' around text.
 * @param label
 * @param controls
 */
export function makeField(
  tag: 'label' | 'div',
  label: string,
  ...controls: (Node | null)[]
): HTMLElement {
  return makeElement(tag, {className: 'pfp-field'}, [
    makeElement('span', {className: 'pfp-field-label', text: label}),
    ...controls,
  ]);
}

/**
 * A live "12 / 100" under a text field. Kept out of the field's label
 * text for screen readers; red past the limit, which only an entry saved
 * before the limits were lowered can be.
 * @param field
 * @param max The field's maxlength.
 */
export function makeCounter(
  field: HTMLInputElement | HTMLTextAreaElement,
  max: number,
): HTMLElement {
  const counter = makeElement('span', {
    className: 'pfp-count',
    'aria-hidden': 'true',
  });
  const update = () => {
    counter.textContent = `${field.value.length} / ${max}`;
    counter.classList.toggle('pfp-count-over', field.value.length > max);
  };
  field.addEventListener('input', update);
  update();
  return counter;
}

/**
 * Builds and shows the dialog. Buttons follow Danbooru's order: primary,
 * then Remove, then Cancel.
 * @param user
 * @param options
 */
function renderSaveDialog(
  user: User,
  {
    url,
    title,
    memo,
    existing,
    editable,
    folders,
    folderId,
    focus,
  }: {
    url: SanitizedUrl | '';
    title: string;
    memo: string;
    existing: PageRecord | null;
    editable: boolean;
    /** The account's folders, removed ones included. */
    folders: FolderRecord[];
    /** Where a new page starts (null for no folder). */
    folderId: string | null;
    focus: 'title' | 'memo';
  },
): void {
  ensureStyles();
  const isEdit = existing !== null;
  const returnFocus = document.activeElement;

  const titleInput = makeElement('input', {
    type: 'text',
    name: 'title',
    maxlength: TITLE_MAX,
    autocomplete: 'off',
  });
  titleInput.value = isEdit ? existing.title : title;
  const memoInput = makeElement('textarea', {
    name: 'memo',
    rows: 3,
    maxlength: MEMO_MAX,
  });
  memoInput.value = isEdit ? existing.memo : memo;
  // The folder it is in or goes into (feature F, F.4): none, a live
  // folder in the list's order, or a new one named below and made only
  // when the page is saved, so a dialog closed makes none (F-16).
  const liveFolders = foldersInOrder(folders);
  const allFolders = byId(folders);
  /** The choice that means where the record is now. */
  const folderOf = (record: PageRecord) =>
    resolveFolder(allFolders, record.folderId) ?? NO_FOLDER;
  const folderSelect = makeElement(
    'select',
    {
      name: 'folder',
      onchange: onFolderChange,
      // How the last pick was made: a key steps through the options, each
      // a change, so only a pointer's pick takes the focus to the name.
      onkeydown: () => (pickedByKey = true),
      onpointerdown: () => (pickedByKey = false),
    },
    [
      makeElement('option', {value: NO_FOLDER, text: 'No folder (Unfiled)'}),
      ...liveFolders.map(folder =>
        makeElement('option', {value: folder.id, text: folder.name}),
      ),
      makeElement('option', {value: NEW_FOLDER, text: 'New folder…'}),
    ],
  );
  /** Where the record is: a new page in none. */
  const firstFolder = isEdit ? folderOf(existing) : NO_FOLDER;
  /**
   * What the choice shows as it opens: where the record is, or for a new
   * page the folder it was asked for (the list page's New inside a
   * folder, final review FR7), which a new page is then saved into.
   */
  const openedFolder = isEdit
    ? firstFolder
    : (resolveFolder(allFolders, folderId ?? undefined) ?? NO_FOLDER);
  folderSelect.value = openedFolder;
  /** The choice that moves nothing: the record's own folder. */
  let folderStart = firstFolder;
  /** The choice as it stands untouched (a twin shows its own folder). */
  const untouchedFolder = () => (twin ? folderStart : openedFolder);
  let folderTouched = false;
  let pickedByKey = false;
  /** Whether the form error is about the folder, which a new pick clears. */
  let folderErrorShown = false;
  const folderNameInput = makeElement('input', {
    type: 'text',
    name: 'folderName',
    maxlength: FOLDER_NAME_MAX,
    autocomplete: 'off',
    oninput: onFolderNameInput,
  });
  // A name a folder has already: the page goes into that one (F-8).
  // A pinned page moved goes to the top of its new place unpinned, as
  // every move puts it: said before Update, and after (final review FR24).
  const pinNote = makeElement('p', {
    className: 'pfp-field-note pfp-pin-note',
    'aria-live': 'polite',
    hidden: true,
  });
  const folderNote = makeElement('p', {
    className: 'pfp-field-note pfp-folder-note',
    'aria-live': 'polite',
    hidden: true,
  });
  const folderNameField = makeField(
    'label',
    'New folder name',
    folderNameInput,
    makeCounter(folderNameInput, FOLDER_NAME_MAX),
  );
  folderNameField.hidden = true;
  // A forum topic is saved to open at its newest page, and a report
  // running up to today to end on the latest date, unless the box below
  // is unticked (Resolved 34, 48).
  let fixedUrl = isEdit
    ? existing.url
    : url && !editable
      ? defaultSaveUrl(url, app.settings.openLatest)
      : url;
  const shownPath = fixedUrl ? toSitePath(fixedUrl) : '';
  // A fixed URL is plain wrapped text rather than a disabled input, so a
  // long link stays fully visible and can still be selected and copied.
  const urlInput = editable
    ? makeElement('input', {
        type: 'text',
        name: 'url',
        autocomplete: 'off',
        spellcheck: 'false',
        inputmode: 'url',
        placeholder: '/posts?tags=...',
        oninput: () => scheduleUrlCheck(),
      })
    : null;
  if (urlInput) urlInput.value = shownPath;
  const urlView =
    urlInput ||
    makeElement('span', {className: 'pfp-url-text', text: shownPath});
  const typeChip = makeElement('span', {className: 'pfp-chip'});
  // Said as it changes while typing (final review R51).
  const urlError = makeElement('p', {
    className: 'pfp-field-error',
    'aria-live': 'polite',
  });
  // An artist's other page saved already (A2): saving moves it here, or
  // nothing is saved, so no artist is saved twice (user request,
  // 2026-12-02).
  const twinNote = makeElement('p', {
    className: 'pfp-field-note',
    'aria-live': 'polite',
    hidden: true,
  });
  // A watched page edited to an address that cannot be watched stops
  // being watched on Update (feature C): said before it happens.
  const watchNote = makeElement('p', {
    className: 'pfp-field-note',
    'aria-live': 'polite',
    hidden: true,
  });
  // Shown for forum topics and reports only (latestKind); ticked when the
  // URL asks for the newest page or the latest end date.
  const latestBox = makeElement('input', {
    type: 'checkbox',
    name: 'latest',
    onchange: onLatestToggle,
  });
  const latestText = makeElement('span');
  const latestField = makeElement('label', {className: 'pfp-check'}, [
    latestBox,
    latestText,
  ]);
  // Shown for wiki and artist pages only (tagFromSavedUrl): their memo
  // shows as a flag while tagging the tag it is about (A2). On unless
  // this page was saved with it off. With no memo there is nothing to
  // show: the box is off and cannot be ticked until a memo is written,
  // then it comes back as it was (user request, 2026-12-02).
  const tagMemoBox = makeElement('input', {
    type: 'checkbox',
    name: 'tagMemo',
    checked: isEdit ? isTagMemoOn(existing) : true,
    onchange: () => {
      tagMemoChoice = tagMemoBox.checked;
    },
  });
  let tagMemoChoice = tagMemoBox.checked;
  const tagMemoField = makeElement('label', {className: 'pfp-check'}, [
    tagMemoBox,
    makeElement('span', {text: 'Show this memo while tagging'}),
  ]);
  const syncTagMemoBox = () => {
    const empty = memoInput.value.trim() === '';
    tagMemoBox.disabled = empty;
    tagMemoBox.checked = !empty && tagMemoChoice;
    tagMemoField.classList.toggle('pfp-disabled', empty);
  };
  memoInput.addEventListener('input', syncTagMemoBox);
  syncTagMemoBox();
  const formError = makeElement('p', {
    className: 'pfp-form-error',
    role: 'alert',
  });
  const primary = makeElement('button', {
    type: 'submit',
    className: 'button-primary',
    text: isEdit ? 'Update' : 'Save',
  });
  const removeButton = isEdit
    ? makeElement('button', {
        type: 'button',
        className: 'button-outline-danger',
        text: 'Remove',
        onclick: onRemove,
      })
    : null;

  const form = makeElement(
    'form',
    {
      className: 'pfp-dialog',
      role: 'dialog',
      'aria-modal': 'true',
      'aria-labelledby': 'pfp-dialog-heading',
      // A click on its text keeps the focus, and the keys, here (final
      // review R44).
      tabindex: -1,
      novalidate: true,
      onsubmit: onSubmit,
      onkeydown: onKeydown,
    },
    [
      makeElement('h2', {
        id: 'pfp-dialog-heading',
        className: 'pfp-dialog-heading',
        text: isEdit ? 'Edit favorite page' : 'Save to Favorite Pages',
      }),
      makeField(
        'label',
        'Title',
        titleInput,
        makeCounter(titleInput, TITLE_MAX),
      ),
      makeField('label', 'Folder', folderSelect),
      folderNameField,
      folderNote,
      pinNote,
      makeField('label', 'Memo', memoInput, makeCounter(memoInput, MEMO_MAX)),
      makeField(
        urlInput ? 'label' : 'div',
        'URL',
        makeElement('span', {className: 'pfp-url-row'}, [urlView, typeChip]),
        urlError,
      ),
      twinNote,
      watchNote,
      // Outside the URL field: an editable one is itself a <label>.
      latestField,
      tagMemoField,
      formError,
      makeElement('div', {className: 'pfp-dialog-buttons'}, [
        primary,
        removeButton,
        makeElement('button', {type: 'button', text: 'Cancel', onclick: close}),
      ]),
    ],
  );
  // Close only when a press both starts and ends on the backdrop, so a drag
  // that leaves the form, or a touch scroll, does not dismiss it; and not
  // just after opening (BACKDROP_GRACE_MS).
  let pressedBackdrop = false;
  const openedAt = Date.now();
  const overlay = makeElement(
    'div',
    {
      id: DIALOG_ID,
      className: 'pfp-overlay',
      onpointerdown: (event: PointerEvent) => {
        pressedBackdrop =
          event.target === overlay &&
          Date.now() - openedAt >= BACKDROP_GRACE_MS;
      },
      onclick: (event: MouseEvent) => {
        if (pressedBackdrop && event.target === overlay) void closeAsked();
      },
    },
    [form],
  );

  // The URL is only savable once it passed the gate and no other saved
  // page holds it. The opening URL is known to qualify (it is the edited
  // page's own URL, or openSaveDialog found nothing saved under it).
  let checkedUrl: SanitizedUrl | null = null;
  let checkSeq = 0;
  /** The artist's other page, saved already (A2). */
  let twin: ArtistTwin | null = null;
  /** The twin's memo put in an empty memo field, until cleared again. */
  let prefilledMemo: string | null = null;
  let checkTimer: ReturnType<typeof setTimeout> | number = 0;
  let busy = false;

  function setMessage(node: HTMLElement, message: string) {
    node.textContent = message;
    node.hidden = !message;
  }

  /** @return The live folder the typed new name is already, if any. */
  function folderNamedHere() {
    const name = cleanFolderName(folderNameInput.value);
    const key = name && folderNameKey(name);
    return key
      ? liveFolders.find(folder => folderNameKey(folder.name) === key)
      : undefined;
  }

  /**
   * A folder removed while the dialog was open is not offered again: the
   * choice falls back to the first, no folder.
   * @param id
   */
  function dropFolderOption(id: string) {
    for (const option of [...folderSelect.options]) {
      if (option.value === id) option.remove();
    }
    const at = liveFolders.findIndex(folder => folder.id === id);
    if (at >= 0) liveFolders.splice(at, 1);
    showTwinNote();
  }

  function showFolderError(message: string) {
    setMessage(formError, message);
    folderErrorShown = true;
  }

  function onFolderChange() {
    folderTouched = true;
    const naming = folderSelect.value === NEW_FOLDER;
    folderNameField.hidden = !naming;
    onFolderNameInput();
    if (naming && !pickedByKey) folderNameInput.focus();
  }

  function onFolderNameInput() {
    folderNameInput.removeAttribute('aria-invalid');
    if (folderErrorShown) {
      setMessage(formError, '');
      folderErrorShown = false;
    }
    const held =
      folderSelect.value === NEW_FOLDER ? folderNamedHere() : undefined;
    setMessage(
      folderNote,
      held ? `You have a folder named "${held.name}": it goes in there.` : '',
    );
    showTwinNote();
    showPinNote();
  }

  /** The record a save changes, when it is one already saved. */
  function savedRecord(): PageRecord | null {
    return twin ? twin.page : existing;
  }

  /** @return Whether the save takes a pinned page to another folder. */
  function unpins(): boolean {
    const record = savedRecord();
    return record !== null && isPinned(record) && folderChange()?.name !== null;
  }

  function showPinNote() {
    // A twin's note says it already.
    setMessage(pinNote, !twin && unpins() ? 'Moving it unpins it.' : '');
  }

  /**
   * The folder change to save, if any, and the name of where the page
   * goes then ('' for no folder); null when the new name is empty.
   */
  function folderChange(): {
    fields: {folderId?: string | null; folderName?: string};
    name: string | null;
  } | null {
    if (folderSelect.value === NEW_FOLDER) {
      const name = cleanFolderName(folderNameInput.value);
      if (!name) return null;
      const held = folderNamedHere();
      // The folder the record is in already: nothing moves (placedIn).
      if (held && held.id === folderStart) return {fields: {}, name: null};
      return {
        fields: {folderName: folderNameInput.value},
        name: held?.name ?? name,
      };
    }
    if (folderSelect.value === folderStart) return {fields: {}, name: null};
    const folder = liveFolders.find(each => each.id === folderSelect.value);
    return {
      fields: {folderId: folder?.id ?? null},
      name: folder?.name ?? '',
    };
  }

  function updateButtons() {
    primary.disabled = busy || checkedUrl === null;
    if (removeButton) removeButton.disabled = busy;
  }

  /** @return The sanitized URL, or null with the reason shown. */
  function applyGate(): SanitizedUrl | null {
    const raw = urlInput ? urlInput.value : fixedUrl;
    const checked = sanitizeUrl(raw);
    const kind = checked.ok ? latestKind(checked.url) : null;
    latestField.hidden = !kind;
    latestText.textContent = kind ? LATEST_LABELS[kind] : '';
    latestBox.checked = checked.ok && Boolean(kind) && isLatest(checked.url);
    tagMemoField.hidden = !checked.ok || tagFromSavedUrl(checked.url) === null;
    const problem =
      checked.ok && isEdit && isWatched(existing)
        ? watchProblem(checked.url)
        : null;
    setMessage(
      watchNote,
      problem
        ? `Updating stops watching it for new ${watchedNoun(
            existing!.url,
          )}: ${problem}`
        : '',
    );
    if (!checked.ok) {
      typeChip.textContent = '?';
      delete typeChip.dataset.type;
      // An empty Add URL form waits for input before complaining.
      setMessage(urlError, raw.trim() ? REJECT_MESSAGES[checked.reason] : '');
      if (urlInput) urlInput.setAttribute('aria-invalid', 'true');
      return null;
    }
    typeChip.textContent = classify(checked.url);
    typeChip.dataset.type = typeChip.textContent;
    setMessage(urlError, '');
    if (urlInput) urlInput.removeAttribute('aria-invalid');
    return checked.url;
  }

  /**
   * Writes the latest-page or latest-date choice into the URL. Unticking
   * a fixed URL goes back to the page the dialog was opened on.
   */
  function onLatestToggle() {
    if (urlInput) {
      const checked = sanitizeUrl(urlInput.value);
      if (!checked.ok) return;
      urlInput.value = toSitePath(withLatest(checked.url, latestBox.checked));
    } else {
      fixedUrl = withLatest(url, latestBox.checked);
      urlView.textContent = toSitePath(fixedUrl);
    }
    scheduleUrlCheck();
  }

  /**
   * The artist's other page, for a new wiki or artist page; any other
   * save has none. A failed check lets the save go on.
   * @param url
   */
  async function lookUpTwin(url: SanitizedUrl): Promise<ArtistTwin | null> {
    if (isEdit || !tagFromSavedUrl(url)) return null;
    try {
      return await findArtistTwin(user.id, url, Date.now());
    } catch (err) {
      console.warn(LOG_PREFIX, 'artist twin check failed', err);
      return null;
    }
  }

  /** Sets the memo field as typing would, so its counter and box follow. */
  function setMemo(text: string) {
    memoInput.value = text;
    memoInput.dispatchEvent(new Event('input', {bubbles: true}));
  }

  /**
   * With a twin, the dialog moves it here (Move it here) or saves nothing
   * (Cancel): its memo fills an empty memo field and its switch the box.
   * @param next
   */
  function setTwin(next: ArtistTwin | null) {
    twin = next;
    primary.textContent = twin ? 'Move it here' : isEdit ? 'Update' : 'Save';
    twinNote.hidden = !twin;
    // The twin keeps its folder unless another is picked.
    folderStart = twin ? folderOf(twin.page) : firstFolder;
    if (!folderTouched) folderSelect.value = untouchedFolder();
    showTwinNote();
    showPinNote();
    if (twin) {
      if (memoInput.value.trim() === '' && twin.page.memo) {
        setMemo(twin.page.memo);
        prefilledMemo = twin.page.memo;
      }
      tagMemoChoice = isTagMemoOn(twin.page);
      syncTagMemoBox();
    } else if (prefilledMemo !== null) {
      if (memoInput.value === prefilledMemo) setMemo('');
      prefilledMemo = null;
    }
  }

  /**
   * What moving the twin here keeps: all of its place, unless another
   * folder is picked, which takes it to the top of that one, unpinned.
   */
  function showTwinNote() {
    if (!twin) return;
    const folder = folderChange();
    const keeps =
      folder?.name === null
        ? 'keeps its memo, folder, place and pin.'
        : folder === null
          ? 'keeps its memo and puts it in the new folder.'
          : folder.name
            ? `keeps its memo and puts it at the top of "${folder.name}"` +
              (isPinned(twin.page) ? ', unpinned.' : '.')
            : 'keeps its memo and takes it out of its folder' +
              (isPinned(twin.page) ? ', unpinned.' : '.');
    twinNote.textContent = `${twinMessage(twin)} Moving it here ${keeps}`;
  }

  function scheduleUrlCheck() {
    clearTimeout(checkTimer);
    const seq = ++checkSeq;
    checkedUrl = null;
    setTwin(null);
    const candidate = applyGate();
    updateButtons();
    if (candidate === null) return;
    checkTimer = setTimeout(async () => {
      let message = '';
      try {
        const holder = await getPageByUrl(user.id, candidate);
        if (holder && (!isEdit || holder.id !== existing.id)) {
          message = `Already saved as "${holder.title}".`;
        }
      } catch (err) {
        message = describeError(err);
      }
      const found = message ? null : await lookUpTwin(candidate);
      if (seq !== checkSeq) return;
      setMessage(urlError, message);
      setTwin(found);
      if (!message) checkedUrl = candidate;
      updateButtons();
    }, URL_CHECK_DELAY_MS);
  }

  function setBusy(value: boolean) {
    busy = value;
    updateButtons();
  }

  async function onSubmit(event: Event) {
    event.preventDefault();
    if (busy || checkedUrl === null) return;
    const folder = folderChange();
    if (!folder) {
      showFolderError('Give the new folder a name.');
      folderNameInput.setAttribute('aria-invalid', 'true');
      folderNameInput.focus();
      return;
    }
    setBusy(true);
    const fields = {
      url: checkedUrl,
      title: titleInput.value,
      memo: memoInput.value,
      // Only for the pages the box is shown on, and with a memo; others
      // keep what they have.
      ...(tagMemoField.hidden || tagMemoBox.disabled
        ? {}
        : {tagMemo: tagMemoBox.checked}),
      ...folder.fields,
    };
    try {
      const moved = twin;
      // Whether the write unpinned it, as stored then (review of FR24).
      const report = {unpinned: false};
      if (isEdit) {
        await updatePage(user.id, existing.id, fields, report);
      } else if (moved) {
        // The twin's record takes this URL: its place, pin and dates stay.
        await updatePage(user.id, moved.page.id, fields, report);
      } else {
        await savePage(user.id, fields);
      }
      const unwatched = !watchNote.hidden;
      const {unpinned} = report;
      close();
      const into =
        folder.name === null
          ? ''
          : (folder.name
              ? ` Moved to "${folder.name}".`
              : ' Moved out of its folder.') +
            (unpinned ? ' No longer pinned.' : '');
      showToast(
        isEdit
          ? `Updated.${into}${unwatched ? ' No longer watched.' : ''}`
          : moved
            ? `Moved here from its ${moved.kind} page.${into}`
            : folder.name
              ? `Saved to Favorite Pages, in "${folder.name}".`
              : 'Saved to Favorite Pages.',
      );
      notifyPagesChanged();
    } catch (err) {
      console.error(LOG_PREFIX, err);
      const message = (err as {message?: unknown} | null)?.message;
      if (message === FOLDER_GONE_ERROR) {
        const gone = folderSelect.value;
        if (gone !== NO_FOLDER && gone !== NEW_FOLDER) dropFolderOption(gone);
        // Back to where the page is, not to the first choice: an Update
        // then moves nothing it was not asked to (final review FR24).
        const stays = [...folderSelect.options].some(
          option => option.value === folderStart,
        );
        folderSelect.value = stays ? folderStart : NO_FOLDER;
        folderNameField.hidden = folderSelect.value !== NEW_FOLDER;
        showTwinNote();
        showPinNote();
        showFolderError(`${describeError(err)} Pick another.`);
      } else if (
        message === FOLDERS_FULL_ERROR ||
        message === FOLDER_NAME_EMPTY_ERROR
      ) {
        showFolderError(describeError(err));
      } else {
        setMessage(formError, describeError(err));
      }
      setBusy(false);
    }
  }

  async function onRemove() {
    if (busy) return;
    setBusy(true);
    // Asked as every other single removal is (final review R41: this one
    // removed at once).
    const {remove, stoppedAsking} = await confirmRemoval(existing!.title);
    if (!remove) {
      setBusy(false);
      removeButton?.focus();
      return;
    }
    try {
      // The Remove button exists only in edit mode, where `existing` is set.
      const removal = await removePages(user.id, [existing!.id]);
      close();
      showRemoved(user.id, removal, removedText(stoppedAsking));
      notifyPagesChanged();
    } catch (err) {
      console.error(LOG_PREFIX, err);
      setMessage(formError, describeError(err));
      setBusy(false);
    }
  }

  function onKeydown(event: KeyboardEvent) {
    // Keep Danbooru's shortcuts (and other scripts) out of the dialog.
    // This also stops Danbooru's own Ctrl+Enter handler from submitting a
    // second time.
    event.stopPropagation();
    if (event.isComposing) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      void closeAsked();
    } else if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      form.requestSubmit();
    } else if (event.key === 'Tab') {
      trapFocus(event, form);
    }
  }

  let stopFitting = () => {};
  let stopKeys = () => {};
  // What the fields held once open; a memo the twin filled in is not
  // the user's typing.
  const opened = {
    title: titleInput.value,
    memo: memoInput.value,
    url: urlInput?.value ?? '',
  };
  let asking = false;

  /**
   * Esc and the backdrop: what was typed is not dropped without asking
   * (final review R49). Cancel is asked for, so it closes at once.
   */
  async function closeAsked() {
    const typed =
      titleInput.value !== opened.title ||
      (memoInput.value !== opened.memo && memoInput.value !== prefilledMemo) ||
      (urlInput !== null && urlInput.value !== opened.url) ||
      folderSelect.value !== untouchedFolder();
    if (!typed) {
      close();
      return;
    }
    if (asking) return;
    asking = true;
    const {confirmed} = await askToConfirm({
      text: isEdit ? 'Discard your changes?' : 'Discard this page?',
      detail: isEdit
        ? 'What you changed here is not saved.'
        : 'It is not saved, and what you typed here is lost.',
      confirm: 'Discard',
      cancel: 'Keep editing',
      danger: true,
    });
    asking = false;
    if (confirmed) close();
  }

  function close() {
    if (!isShown(overlay)) return;
    clearTimeout(checkTimer);
    checkSeq++;
    stopFitting();
    stopKeys();
    hideOverlay(overlay);
    overlays.dialogClose = null;
    if (returnFocus instanceof HTMLElement && returnFocus.isConnected) {
      returnFocus.focus({preventScroll: true});
    }
  }

  checkedUrl = applyGate();
  // A new wiki or artist page waits for its twin check before it can be
  // saved, so it is never saved beside its twin by a quick Save.
  if (checkedUrl !== null && !isEdit && tagFromSavedUrl(checkedUrl)) {
    const initialUrl: SanitizedUrl = checkedUrl;
    const seq = ++checkSeq;
    checkedUrl = null;
    void lookUpTwin(initialUrl).then(found => {
      if (seq !== checkSeq) return;
      setTwin(found);
      checkedUrl = initialUrl;
      updateButtons();
    });
  }
  setMessage(urlError, urlError.textContent);
  setMessage(formError, '');
  updateButtons();
  overlays.dialogClose = close;
  keepTouches(overlay);
  showOverlay(overlay);
  stopFitting = fitToVisualViewport(overlay);
  stopKeys = holdKeys(overlay, () => void closeAsked());
  if (focus === 'memo') {
    const end = memoInput.value.length;
    memoInput.focus();
    memoInput.setSelectionRange(end, end);
    memoInput.scrollTop = memoInput.scrollHeight;
  } else {
    titleInput.focus();
    titleInput.select();
  }
}
