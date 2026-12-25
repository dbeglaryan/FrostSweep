// The words and rows of the summary on the Tidy page.
// Every number comes from the plan, which is already made, so the summary always adds up.
//
// Runtime imports name the .ts file, so the unit tests can load this module in Node.
import type { Plan, PlanItem } from '../types';
import type { RowDetail } from './details.ts';
import { baseName } from './errors.ts';
import { countItems, formatCount, formatSize, fullStop, joinAnd, plural } from './format.ts';
import { categoryLabel, moveGroups, reasonsLine, relativeTo, type PlanCounts } from './plan.ts';
import type { Tidied } from './planQueue.ts';

/** A line with a path in it, in its parts: only the path is in the font for paths. */
export interface PathWords {
  before: string;
  path?: string;
  after?: string;
}

/** One row of "Where files will go": a folder files go into, and the rules that send them there. */
export interface Destination {
  folder: string;
  categories: string[];  // most files first; almost always one
  files: number;
  size: number;
  details?: RowDetail[]; // that its files leave a synced folder or this drive, when some do
}

/** What a row of "Where files will go" says of its files: that they leave a synced folder or this drive. */
function groupDetails(items: PlanItem[], locale?: string): RowDetail[] {
  const services = new Map<string, number>();
  let away = 0;
  for (const item of items) {
    if (item.leaves_sync) services.set(item.leaves_sync, (services.get(item.leaves_sync) ?? 0) + 1);
    if (item.cross_drive) away += 1;
  }
  const details = [...services].map(([service, n]): RowDetail => ({
    kind: 'sync',
    text: n === items.length ? `Leaves ${service}` : `${formatCount(n, locale)} ${n === 1 ? 'leaves' : 'leave'} ${service}`,
  }));
  if (away > 0) {
    details.push({ kind: 'drive', text: away === items.length ? 'Another drive' : `${formatCount(away, locale)} to another drive` });
  }
  return details;
}

/**
 * One row per folder that files go into, most files first. The groups of the plan dialog are the same,
 * in the same order.
 */
export function destinations(items: PlanItem[]): Destination[] {
  return moveGroups(items).map(g => {
    const details = groupDetails(g.items);
    return {
      folder: g.folder,
      categories: g.categories,
      files: g.items.length,
      size: g.size,
      ...(details.length > 0 ? { details } : {}),
    };
  });
}

/** The whole folder as shares: the files each destination gets, and the items that stay. */
export interface ShareOfAll {
  pieces: number[];  // in the order of the rows
  stay: number;
  label: string;     // the same in words
}

/** What the strip in the summary shows, and its words for a screen reader: "Images 74, Documents 58, staying 53". */
export function shareOfAll(rows: Pick<Destination, 'categories' | 'files'>[], stay: number, locale?: string): ShareOfAll {
  const words = rows.map(r => `${joinAnd(r.categories.map(categoryLabel))} ${formatCount(r.files, locale)}`);
  if (stay > 0) words.push(`staying ${formatCount(stay, locale)}`);
  return { pieces: rows.map(r => r.files), stay, label: words.join(', ') };
}

/** What the summary says of the folder after a run, until it is looked through again. After Stop it is not done. */
export function tidiedWords(name: string, { when, left }: Tidied, locale?: string): { small: string; title: string } {
  if (left === 0) return { small: fullStop(`${name} was tidied ${when}`), title: 'Look through it again to see if anything new needs sorting.' };
  return {
    small: fullStop(`You stopped tidying ${name} ${when}`),
    title: left === null ? 'Look through it again to go on.' : `Look through it again to go on with the ${left === 1 ? 'file that is' : `${formatCount(left, locale)} files that are`} left.`,
  };
}

/** The first sentence of a title, which is the answer, and what follows it, which stands quietly under it. */
export function answerAndRest(title: string): [string, string | undefined] {
  const end = title.indexOf('. ');
  return end < 0 ? [title, undefined] : [title.slice(0, end + 1), title.slice(end + 2)];
}

/**
 * Where a destination is: from the tidied folder when it is inside it
 * ("Downloads\Images"), else in full.
 */
export function destinationText(folder: string, path: string): string {
  const below = relativeTo(folder, path);
  if (below === path) return path;
  return `${baseName(folder)}${folder.includes('\\') ? '\\' : '/'}${below}`;
}

/** How big the files of the folder are, and what that size leaves out. */
export interface FolderSize {
  bytes: number;
  subfolders: boolean;  // whether its subfolders were looked through
  folders: number;      // folders that stay whole, whose files nobody measured
  files: number;        // files whose size could not be read
}

/** The size of what moves and what stays together, or null from an older file service. */
export function folderSize(plan: Pick<Plan, 'total_size_bytes' | 'staying_size'>, subfolders: boolean): FolderSize | null {
  const s = plan.staying_size;
  return s ? { bytes: plan.total_size_bytes + s.bytes, subfolders, folders: s.folders_not_measured, files: s.files_not_measured } : null;
}

/**
 * The small line over the title: "Downloads has 265 items (1.4 GB)." What the size leaves out is
 * said too, as a project folder can be bigger than all the rest.
 */
export function itemsLine(folder: string, c: PlanCounts, locale?: string, size: FolderSize | null = null): string {
  const items = `${baseName(folder)} has ${countItems(c.total, locale)}`;
  if (!size || c.total === 0) return `${items}.`;
  const out = [
    ...(size.folders > 0 ? [plural(size.folders, 'folder that stays whole', 'folders that stay whole', locale)] : []),
    ...(size.files > 0 ? [plural(size.files, 'file that could not be read', 'files that could not be read', locale)] : []),
    ...(size.subfolders ? [] : ['its subfolders']),
  ];
  return `${items} (${formatSize(size.bytes, locale)}${out.length > 0 ? `, without ${joinAnd(out)}` : ''}).`;
}

/** Which state the summary is in, or null while there is nothing to say. */
export type SummaryState = 'down' | 'looking' | 'problem' | 'tidied' | 'filters' | 'nothing' | 'plan' | null;

/**
 * One state at a time, in this order. The file service not running comes first: nothing can be
 * looked through then, so the page never says it is looking. 'problem' has a notice of its own
 * instead of the summary.
 */
export function summaryState(s: {
  serviceDown: boolean;
  waiting: 'look' | 'update' | null;
  problem: boolean;          // the plan for the choice on screen could not be made
  tidied: boolean;           // the folder was just tidied
  filterProblem: boolean;    // the filters leave nothing to move
  counts: PlanCounts | null; // of the plan on screen
}): SummaryState {
  if (s.serviceDown) return 'down';
  if (lookingThrough(s)) return 'looking';
  if (s.problem) return 'problem';
  if (s.tidied) return 'tidied';
  if (s.filterProblem) return 'filters';
  if (s.counts === null) return null;
  return s.counts.move === 0 ? 'nothing' : 'plan';
}

/**
 * Whether a folder is being looked through, for the card and the window title alike. While the
 * file service is not running the look waits to be asked again, but nothing is looked through.
 */
export function lookingThrough(s: { serviceDown: boolean; waiting: 'look' | 'update' | null }): boolean {
  return !s.serviceDown && s.waiting === 'look';
}

/** Under "Nothing needs to move.": why each item stays. */
export function nothingLine(folder: string, c: PlanCounts, locale?: string): string {
  const name = baseName(folder);
  if (c.total === 0) return `There are no files in ${name}.`;
  const reasons = reasonsLine(c.reasons, locale, c.service);
  if (c.total === 1) return `The only item in ${name} is in place or stays for a reason: ${reasons}.`;
  return `All ${formatCount(c.total, locale)} items are in place or stay for a reason: ${reasons}.`;
}
