// Dropping pages on a folder while they are dragged (feature F, F.5d;
// F-11, F-17, F-20): where a drop on a folder's row lands, which folders
// the strip offers, and the strip, the pill and the marks a drag shows.
import type {ActiveFolder} from '../../model/folder';
import {makeElement} from '../../ui/dom';
import {makeIcon} from '../../ui/icons';

/** Where dropped pages go: a folder's id (null for none), or the picker. */
export type DropTarget = {folder: string | null} | {other: true};

/** The most folder chips a strip offers before Other folder…. */
export const STRIP_CHIPS_MAX = 8;

/** The class of what a drag may drop on, while it moves. */
export const DROP_CANDIDATE = 'pfp-drop-candidate';

/** The class of the one it is over. */
export const DROP_TARGET = 'pfp-drop-target';

/**
 * Where a point falls on a row a page is dragged over (F-11): the middle
 * half of a folder's row drops the page into the folder; the quarters at
 * either end are between rows, where the drag moves it in the list.
 * @param top The row's top.
 * @param height
 * @param y The point, in the same coordinates.
 */
export function zoneOf(
  top: number,
  height: number,
  y: number,
): 'before' | 'into' | 'after' {
  if (y < top + height / 4) return 'before';
  if (y > top + (height * 3) / 4) return 'after';
  return 'into';
}

/**
 * The folders a drag's strip offers (F-11 E, mock-up 12): this browser's
 * recent ones first, newest first, then the rest in the list's order;
 * never the folder on view.
 * @param live The live folders, in the list's order.
 * @param recent This browser's recent folders, newest first; ids of
 *     folders removed since are passed over.
 * @param current The folder on view; null at the top of the list.
 * @param max The most chips.
 * @return The chips, and how many other folders Other folder… holds.
 */
export function stripFolders(
  live: readonly ActiveFolder[],
  recent: readonly string[],
  current: string | null,
  max: number,
): {chips: ActiveFolder[]; others: number} {
  const offered = live.filter(folder => folder.id !== current);
  const byId = new Map(offered.map(folder => [folder.id, folder]));
  const first = [...new Set(recent)]
    .map(id => byId.get(id))
    .filter((folder): folder is ActiveFolder => folder !== undefined);
  const chips = [
    ...first,
    ...offered.filter(folder => !first.includes(folder)),
  ].slice(0, Math.max(0, max));
  return {chips, others: offered.length - chips.length};
}

/**
 * The strip of folders a drag of pages shows at the top of the window
 * (F-11 E): a label, Unfiled first when a folder is on view, the folders,
 * then Other folder… (the picker) with the count of the folders it alone
 * holds. Only the pointer uses it, so screen readers pass it over; Move
 * to folder… in the menus is their way.
 * @param spec `recent` whether the first chips are recent ones, which
 *     the label says.
 */
export function makeStrip({
  chips,
  others,
  inFolder,
  recent,
}: {
  chips: readonly ActiveFolder[];
  others: number;
  inFolder: boolean;
  recent: boolean;
}): HTMLElement {
  const chip = (
    className: string,
    data: Record<string, string>,
    icon: SVGElement,
    name: string,
  ) =>
    makeElement('span', {className: `pfp-drop-chip ${className}`, ...data}, [
      icon,
      makeElement('span', {className: 'pfp-drop-name', text: name}),
    ]);
  const other = chip(
    'pfp-drop-other',
    {'data-other': ''},
    makeIcon('search'),
    'Other folder…',
  );
  other.append(makeElement('span', {className: 'pfp-drop-count'}));
  const strip = makeElement(
    'div',
    {className: 'pfp-drop-strip', 'aria-hidden': 'true'},
    [
      makeElement('span', {className: 'pfp-drop-label'}, [
        makeIcon('clock'),
        recent ? 'Recent folders' : 'Folders',
      ]),
      inFolder
        ? chip('pfp-drop-out', {'data-folder': ''}, makeIcon('out'), 'Unfiled')
        : null,
      ...chips.map(folder =>
        chip(
          'pfp-drop-folder',
          {'data-folder': folder.id},
          makeIcon('folder'),
          folder.name,
        ),
      ),
      other,
    ],
  );
  setOthers(strip, others);
  return strip;
}

/**
 * @param strip
 * @param others
 */
function setOthers(strip: HTMLElement, others: number) {
  const count = strip.querySelector<HTMLElement>('.pfp-drop-count')!;
  strip.dataset.others = String(others);
  count.textContent = others ? others.toLocaleString('en') : '';
  count.hidden = others === 0;
}

/**
 * Keeps a strip on the page to `lines` lines (one on a PC, two on a
 * phone: mock-up 12): the last folders give way, and Other folder… counts
 * them. Measured, so it does nothing where nothing is laid out.
 * @param strip On the page.
 * @param lines
 */
export function fitStrip(strip: HTMLElement, lines: number): void {
  const all = () => [...strip.querySelectorAll<HTMLElement>('.pfp-drop-chip')];
  const lineCount = () => new Set(all().map(chip => chip.offsetTop)).size;
  let others = Number(strip.dataset.others);
  while (lineCount() > lines) {
    const folders = strip.querySelectorAll('.pfp-drop-folder');
    if (!folders.length) break;
    folders[folders.length - 1].remove();
    // The count widens Other folder…: measured with it.
    setOthers(strip, ++others);
  }
}

/**
 * The pill that follows the pointer (F-20): the title, a line that says
 * where a drop goes, and with several pages a stack and their count.
 * @param title The page the pointer took.
 * @param count How many pages it carries.
 */
export function makePill(title: string, count: number): HTMLElement {
  return makeElement(
    'div',
    {
      className: count > 1 ? 'pfp-drag-pill pfp-drag-stack' : 'pfp-drag-pill',
      'aria-hidden': 'true',
    },
    [
      makeElement('span', {className: 'pfp-pill-title', text: title}),
      makeElement('span', {className: 'pfp-pill-where'}),
      count > 1
        ? makeElement('span', {
            className: 'pfp-pill-count',
            text: count.toLocaleString('en'),
          })
        : null,
    ],
  );
}

/**
 * @param pill
 * @param where What a drop does now; with `aimed`, an open folder before
 *     it, as it is over somewhere to drop.
 * @param aimed
 */
export function setPillWhere(pill: HTMLElement, where: string, aimed: boolean) {
  pill
    .querySelector('.pfp-pill-where')!
    .replaceChildren(
      ...(aimed ? [makeIcon('folder-open')] : []),
      makeElement('span', {text: where}),
    );
  pill.classList.toggle('pfp-pill-aimed', aimed);
}

/**
 * Marks what the drag is over (F-11 A, B): a solid ring and a tint, a
 * folder's icon opened (CSS hides the closed one), and on a folder's row
 * "Move into this folder" in its memo's place.
 * @param element A folder's row, a chip of the strip, or the path's top.
 * @return Takes the marks away.
 */
export function markTarget(element: HTMLElement): () => void {
  element.classList.add(DROP_TARGET);
  const added: Element[] = [];
  const icon = element.querySelector('.pfp-icon-folder');
  if (icon) {
    const open = makeIcon('folder-open');
    icon.before(open);
    added.push(open);
  }
  const memo = element.querySelector('.pfp-col-memo');
  if (memo) {
    const hint = makeElement('span', {
      className: 'pfp-drop-hint',
      text: 'Move into this folder',
    });
    memo.append(hint);
    added.push(hint);
  }
  return () => {
    element.classList.remove(DROP_TARGET);
    for (const node of added) node.remove();
  };
}
