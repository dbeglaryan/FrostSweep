import type { LeftAlone, Plan, PlanItem, PlanSkip } from '../types';
// The .ts ending lets the unit tests load this module in Node.
import { compareNames, countFiles, countFolders, formatCount, formatSize, joinAnd, visible } from './format.ts';

export function folderOf(path: string): string {
  return path.slice(0, Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')));
}

/** The name of a file, after its folder. */
export function nameOf(path: string): string {
  return path.slice(Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1);
}

/** The files that go into one folder, and the rules that send them there. */
export interface MoveGroup {
  folder: string;
  categories: string[];  // most files first; almost always one
  items: PlanItem[];     // by name, each file kept together with another under that one
  size: number;
}

/**
 * The files by name, as a file manager lists them. Those kept together stay so: the plan has them one
 * after the other, the one that leads first. The run itself goes by the order of the plan.
 */
function inNameOrder(items: PlanItem[]): PlanItem[] {
  const sets: PlanItem[][] = [];
  for (const item of items) {
    const last = sets.at(-1);
    if (item.unit?.role === 'follower' && last?.[0].unit?.family === item.unit.family) last.push(item);
    else sets.push([item]);
  }
  return sets.sort(([a], [b]) => compareNames(a.source, b.source)).flat();
}

/**
 * One group per folder that files go into, most files first, then the larger one. The plan and
 * "Where files will go" both list them so, so their rows and groups are the same.
 */
export function moveGroups(items: PlanItem[]): MoveGroup[] {
  const groups = new Map<string, { items: PlanItem[]; size: number; categories: Map<string, number> }>();
  for (const item of items) {
    const folder = folderOf(item.target);
    let g = groups.get(folder);
    if (!g) groups.set(folder, g = { items: [], size: 0, categories: new Map() });
    g.items.push(item);
    g.size += item.size;
    g.categories.set(item.category, (g.categories.get(item.category) ?? 0) + 1);
  }
  return [...groups].map(([folder, g]) => ({
    folder,
    categories: [...g.categories].sort((a, b) => b[1] - a[1]).map(([name]) => name),
    items: inNameOrder(g.items),
    size: g.size,
  })).sort((a, b) => b.items.length - a.items.length || b.size - a.size || a.folder.localeCompare(b.folder));
}

/** The part of path below folder. Any other path, and the folder itself, is shown whole. */
export function relativeTo(folder: string, path: string): string {
  if (!path.startsWith(folder)) return path;
  const rest = path.slice(folder.length);
  // C:\in2 starts with C:\in as well, but is not inside it.
  const inside = /[\\/]$/.test(folder) || /^[\\/]/.test(rest);
  const relative = rest.replace(/^[\\/]+/, '');
  return inside && relative !== '' ? relative : path;
}

/**
 * Why something stays where it is, in the order the reasons line names them: first what FrostSweep
 * never moves, then what the rules decided, then what is kept together, and the rarest last.
 */
export const STAY_ORDER = [
  'project', 'app', 'unfinished', 'shortcut', 'hidden', 'cloud', 'protected', 'in_place', 'identical',
  'identical_moves', 'no_rule', 'together', 'saved_page', 'page_folder', 'unreadable', 'filtered', 'other',
] as const;
export type StayReason = typeof STAY_ORDER[number];
export type StayCounts = Partial<Record<StayReason, number>>;

// What follows the count in the reasons line, for one and for more.
const STAY_WORDS: Record<StayReason, [string, string]> = {
  project: ['project folder', 'project folders'],
  app: ['app', 'apps'],
  unfinished: ['unfinished download', 'unfinished downloads'],
  shortcut: ['shortcut', 'shortcuts'],
  hidden: ['hidden or system file', 'hidden or system files'],
  cloud: ['only in the cloud', 'only in the cloud'],
  protected: ['in a protected folder', 'in a protected folder'],
  in_place: ['already in place', 'already in place'],
  identical: ['exact copy already there', 'exact copies already there'],
  identical_moves: ['exact copy of a file that moves', 'exact copies of files that move'],
  no_rule: ['that fits no rule', 'that fit no rule'],
  together: ['kept together with another file', 'kept together with other files'],
  saved_page: ['saved web page', 'saved web pages'],
  page_folder: ['kept with a saved web page', 'kept with a saved web page'],
  unreadable: ['that could not be read', 'that could not be read'],
  filtered: ['left out by your options', 'left out by your options'],
  other: ['for another reason', 'for other reasons'],
};

/**
 * The rows of "Stay where they are" in the plan: finer than the reasons line, so that each code of
 * the engine has its own words. A few codes that mean the same to a person share
 * a row. They come in the order of the reason each counts as. 'other' is a row whose code and
 * sentence are both new to this page.
 */
export const STAY_KINDS = [
  'project', 'app', 'unfinished', 'shortcut', 'hidden', 'scratch_copy', 'cloud', 'protected', 'in_place',
  'identical', 'identical_moves', 'no_rule', 'no_destination', 'family', 'family_no_name', 'put_back', 'saved_page',
  'saved_page_folder', 'unreadable', 'filtered', 'reserved_name', 'destination_unusable',
  'not_planned', 'link_on_the_way', 'folder_replaced', 'changed', 'gone', 'name_taken', 'other',
] as const;
export type StayKind = typeof STAY_KINDS[number];

// The reason of the reasons line that each row counts as.
const KIND_REASONS: Record<StayKind, StayReason> = {
  project: 'project', app: 'app', unfinished: 'unfinished', shortcut: 'shortcut',
  hidden: 'hidden', scratch_copy: 'hidden', cloud: 'cloud', protected: 'protected', in_place: 'in_place',
  identical: 'identical', identical_moves: 'identical_moves', no_rule: 'no_rule', no_destination: 'no_rule', family: 'together',
  family_no_name: 'together', put_back: 'together', saved_page: 'saved_page', saved_page_folder: 'page_folder',
  unreadable: 'unreadable',
  filtered: 'filtered', reserved_name: 'other', destination_unusable: 'other', not_planned: 'other',
  link_on_the_way: 'other', folder_replaced: 'other', changed: 'other', gone: 'other', name_taken: 'other',
  other: 'other',
};

// The code the engine gives each row that stays. The code decides,
// because the sentence beside it may be reworded. A hidden file, one marked as a system file, and a
// device or pipe are all files the computer uses.
const CODE_KINDS = new Map<string, StayKind>([
  ['project', 'project'], ['app', 'app'], ['unfinished', 'unfinished'], ['shortcut', 'shortcut'],
  ['hidden', 'hidden'], ['system', 'hidden'], ['special', 'hidden'], ['scratch_copy', 'scratch_copy'],
  ['cloud_only', 'cloud'], ['protected', 'protected'], ['in_place', 'in_place'], ['identical', 'identical'],
  ['no_rule', 'no_rule'], ['no_destination', 'no_destination'], ['unreadable', 'unreadable'],
  ['family', 'family'], ['family_no_name', 'family_no_name'], ['put_back', 'put_back'],
  ['saved_page', 'saved_page'], ['saved_page_folder', 'saved_page_folder'],
  ['reserved_name', 'reserved_name'], ['destination_unusable', 'destination_unusable'],
  ['not_planned', 'not_planned'], ['link_on_the_way', 'link_on_the_way'], ['folder_replaced', 'folder_replaced'],
  ['changed', 'changed'], ['gone', 'gone'], ['name_taken', 'name_taken'],
]);

// For a row without a code, from an older engine, or with one this page does not know yet (such as
// 'left_alone', which the engine gives a reason of its own that has no code), the start of the
// engine's sentence decides.
const SENTENCES: [RegExp, StayKind][] = [
  [/^Project folder, kept whole/, 'project'],
  [/^App folder, kept whole/, 'app'],
  [/^Unfinished download/, 'unfinished'],
  [/^Link\b/, 'shortcut'],
  [/^(Hidden|Special file)\b/, 'hidden'],
  // FrostSweep's own copy of a file that was moving when it stopped.
  [/^A scratch copy of FrostSweep/, 'scratch_copy'],
  [/^Cloud-only file/, 'cloud'],
  [/^System, program or app data folder/, 'protected'],
  [/^Already in the right folder/, 'in_place'],
  [/^Identical copy/, 'identical'],
  [/^Type in no category/, 'no_rule'],
  [/^Category '.+' has no destination folder/, 'no_destination'],
  [/^(Could not be read|Cannot be read)/, 'unreadable'],
  // Files kept together, and the parts of a saved web page.
  [/^Kept with a file it belongs with/, 'family'],
  [/^(No free name for all the files|Its name is taken there, and a cue sheet|Two of the files kept together)/, 'family_no_name'],
  [/^Moved, then put back/, 'put_back'],
  [/^Saved web page/, 'saved_page'],
  [/^Part of a saved web page/, 'saved_page_folder'],
  // Such as "CON.txt" or a name ending in a dot, which Windows reads as another file's name.
  [/^Name Windows cannot use/, 'reserved_name'],
  [/^Its destination folder cannot be used/, 'destination_unusable'],
  [/^Could not be planned/, 'not_planned'],
  // Something took the place of a folder after FrostSweep looked at it, so it moves nothing there.
  [/^A folder on its way is now a link/, 'link_on_the_way'],
  [/^The folder being sorted was replaced/, 'folder_replaced'],
  // Found while moving: the plan no longer fit this file.
  [/^Changed after the plan was made/, 'changed'],
  [/^No longer there/, 'gone'],
  [/^Its new name was taken after the plan was made/, 'name_taken'],
];

/** Where the files of the plan go. A copy that stays because of one of them is a copy of a file that moves. */
export function targetsOf(items: Pick<PlanItem, 'target'>[]): Set<string> {
  return new Set(items.map(i => i.target));
}

/**
 * Which row of "Stay where they are" a row that stays is in: by its code, else by its sentence. An
 * exact copy is of a file already there, or of one that goes there in the same plan: then its match
 * is among `targets`, where the plan's files go.
 */
export function stayKindOf(s: Pick<PlanSkip, 'reason' | 'code'> & Partial<Pick<PlanSkip, 'match'>>, targets?: Set<string>): StayKind {
  const byCode = s.code ? CODE_KINDS.get(s.code) : undefined;
  const kind = byCode ?? SENTENCES.find(([match]) => match.test(s.reason))?.[1] ?? 'other';
  return kind === 'identical' && s.match && targets?.has(s.match) ? 'identical_moves' : kind;
}

// The words the scan counts what it leaves alone by. They are the keys of its counts.
const LEFT_ALONE_REASONS: Record<string, StayReason> = {
  project: 'project', app: 'app', link: 'shortcut', system: 'protected', hidden: 'hidden', special: 'hidden',
  unfinished: 'unfinished', 'cloud-only': 'cloud', unreadable: 'unreadable', 'unknown type': 'no_rule',
  'reserved name': 'other', family: 'together', 'saved web page': 'saved_page', 'saved web page folder': 'page_folder',
};

export function leftAloneCounts(left: LeftAlone): StayCounts {
  const counts: StayCounts = {};
  for (const [code, n] of Object.entries(left.counts)) {
    const reason = LEFT_ALONE_REASONS[code] ?? 'other';
    counts[reason] = (counts[reason] ?? 0) + n;
  }
  return counts;
}

/**
 * What a look for copies left alone, one line for each: "website: project folder, holds .git". The
 * file service lists 200 of them at most, folders first.
 */
export function leftAloneList(folder: string, left: LeftAlone): string[] {
  return left.items.map(i => {
    const reason = LEFT_ALONE_REASONS[i.reason] ?? 'other';
    const why = reason === 'unreadable' ? 'could not be read' : STAY_WORDS[reason][0];
    return `${visible(relativeTo(folder, i.path))}: ${why}${reason === 'project' && i.detail ? `, holds ${i.detail}` : ''}`;
  });
}

/**
 * "3 project folders, 2 unfinished downloads, 1 shortcut, 39 already in place and 2 that fit no
 * rule": reasons with no items are left out, and the last two are joined with "and". service names
 * what syncs the folder, for "4 only in OneDrive"; without it they are "only in the cloud".
 */
export function reasonsLine(counts: StayCounts, locale?: string, service?: string): string {
  return joinAnd(STAY_ORDER.filter(r => (counts[r] ?? 0) > 0).map(r => {
    const n = counts[r]!;
    const words = r === 'cloud' && service ? `only in ${service}` : STAY_WORDS[r][n === 1 ? 0 : 1];
    return `${formatCount(n, locale)} ${words}`;
  }));
}

export interface PlanCounts {
  move: number;     // m: the files that move
  folders: number;  // f: the folders they go into
  stay: number;     // s: the items that stay. A folder kept whole is one item.
  total: number;    // N: every item of the folder, m + s
  reasons: StayCounts;
  service?: string; // what syncs the folder, such as OneDrive, when the engine names it
}

/**
 * The counting rule: every item moves or stays, so the two add up to all of them. A file the
 * filters left out stays where it is too, so it counts as one that stays.
 */
export function planCounts(plan: Pick<Plan, 'items' | 'skipped' | 'filtered_out' | 'synced'>): PlanCounts {
  const reasons: StayCounts = {};
  const targets = targetsOf(plan.items);
  for (const s of plan.skipped) {
    const reason = KIND_REASONS[stayKindOf(s, targets)];
    reasons[reason] = (reasons[reason] ?? 0) + 1;
  }
  if (plan.filtered_out > 0) reasons.filtered = plan.filtered_out;
  const move = plan.items.length;
  const stay = plan.skipped.length + plan.filtered_out;
  return {
    move, stay, total: move + stay, reasons,
    folders: new Set(plan.items.map(i => folderOf(i.target))).size,
    ...(plan.synced ? { service: plan.synced.service } : {}),
  };
}

/** "212 files can go into 6 folders. 53 will stay where they are." */
export function planTitle(c: PlanCounts, locale?: string): string {
  if (c.move === 0) return 'Nothing needs to move.';
  const stay = c.stay === 0 ? '' : c.stay === 1 ? ' 1 will stay where it is.'
    : ` ${formatCount(c.stay, locale)} will stay where they are.`;
  return `${countFiles(c.move, locale)} can go into ${countFolders(c.folders, locale)}.${stay}`;
}

/** "53 stay where they are: 3 project folders and 50 already in place." Empty when nothing stays. */
export function stayLine(c: PlanCounts, locale?: string): string {
  if (c.stay === 0) return '';
  const head = c.stay === 1 ? '1 stays where it is' : `${formatCount(c.stay, locale)} stay where they are`;
  return `${head}: ${reasonsLine(c.reasons, locale, c.service)}.`;
}

/** The sentence beside the plan's buttons: "212 files will move. 53 stay where they are." */
export function planFooter(c: PlanCounts, locale?: string): string {
  const move = c.move === 0 ? 'Nothing will move.' : `${countFiles(c.move, locale)} will move.`;
  if (c.stay === 0) return move;
  return `${move} ${c.stay === 1 ? '1 stays where it is.' : `${formatCount(c.stay, locale)} stay where they are.`}`;
}

// --- The plan dialog ---

/** The rows a group shows at first, and how many more each "Show more" adds. */
export const PAGE = 200;
/** A plan of this many items or fewer opens with every group open. A longer one opens the first. */
export const OPEN_ALL_UP_TO = 100;

/** The dialog's title: "Move 212 files (1.2 GB) into 6 folders". size is that of the files that move. */
export function planDialogTitle(c: PlanCounts, size: number, locale?: string): string {
  if (c.move === 0) return 'Nothing needs to move.';
  return `Move ${countFiles(c.move, locale)} (${formatSize(size, locale)}) into ${countFolders(c.folders, locale)}`;
}

/**
 * The line under the title: "From C:\Users\you\Downloads, with its subfolders. No filters. If a
 * name is taken, a number is added." filters is the sentence of the options that leave files out.
 * The engine adds a number to a taken name whichever way exact copies are handled.
 */
export function planDescription(folder: string, recursive: boolean, filters: string, moves: boolean): string {
  const taken = moves ? ' If a name is taken, a number is added.' : '';
  return `From ${folder}, ${recursive ? 'with' : 'without'} its subfolders. ${filters || 'No filters.'}${taken}`;
}

/**
 * The groups that start open: every one when the plan lists 100 rows or fewer, else only the first,
 * so that a long plan opens at once and can be seen as a whole. Files the filters leave out are no rows, so they do not count.
 */
export function startOpen(keys: string[], plan: Pick<Plan, 'items' | 'skipped'>): Set<string> {
  const rows = plan.items.length + plan.skipped.length;
  return new Set(rows <= OPEN_ALL_UP_TO ? keys : keys.slice(0, 1));
}

/** "Showing 200 of 1,234 files." under a group that does not show all of its files yet. */
export function showingLine(shown: number, total: number, locale?: string): string {
  return `Showing ${formatCount(shown, locale)} of ${countFiles(total, locale)}.`;
}

/** The link under such a group. It names the rows it adds, which are at most PAGE. */
export function showMoreLabel(shown: number, total: number, locale?: string): string {
  return `Show ${formatCount(Math.min(PAGE, total - shown), locale)} more`;
}

/** One row of "Stay where they are": how many, what they are, why they stay and a few names. */
export interface StayRow {
  key: string;
  kind: StayKind;
  count: number;
  label: string;     // "3 project folders"
  why: string;       // "Kept whole, so what is inside still works."
  examples: string;  // "website-draft, budget-app and 1 more", or '' when the engine names none
  // Every name, and for a project or an app what makes it one. Empty when the examples say it all.
  list: string[];
}

// What follows the count, for one and for more, then why they stay, for one and for more.
// {computer} is "this PC", "this Mac" or "this computer". The kind 'other' uses the engine's sentence.
const STAY_ROW_WORDS: Record<Exclude<StayKind, 'other'>, [string, string, string, string]> = {
  project: ['project folder', 'project folders',
    'Kept whole, so what is inside still works.', 'Kept whole, so what is inside still works.'],
  app: ['app', 'apps', 'Moving an app can stop it from starting.', 'Moving an app can stop it from starting.'],
  unfinished: ['unfinished download', 'unfinished downloads',
    'Still downloading. It can move once it finishes.', 'Still downloading. They can move once they finish.'],
  shortcut: ['shortcut', 'shortcuts', 'Shortcuts and links stay where they are.', 'Shortcuts and links stay where they are.'],
  hidden: ['hidden or system file', 'hidden or system files',
    'Your computer uses it. Moving it could break something.', 'Your computer uses them. Moving them could break something.'],
  scratch_copy: ['unfinished copy made by FrostSweep', 'unfinished copies made by FrostSweep',
    'FrostSweep made it while moving a file, and takes care of it itself.',
    'FrostSweep made them while moving files, and takes care of them itself.'],
  cloud: ['only in the cloud', 'only in the cloud',
    'It is not on {computer}, so it stays in the cloud.', 'They are not on {computer}, so they stay in the cloud.'],
  protected: ['in a protected folder', 'in a protected folder',
    'Your computer needs the files in this folder.', 'Your computer needs the files in these folders.'],
  in_place: ['already in place', 'already in place', 'It is already in the right folder.', 'They are already in the right folder.'],
  identical: ['exact copy already there', 'exact copies already there',
    'The same file is already in the folder it would go to.', 'The same files are already in the folders they would go to.'],
  identical_moves: ['exact copy of a file that moves', 'exact copies of files that move',
    'The same file goes to that folder in this plan, so this copy stays.',
    'The same files go to those folders in this plan, so these copies stay.'],
  no_rule: ['that fits no rule', 'that fit no rule',
    'No rule says where it goes, so it stays.', 'No rule says where they go, so they stay.'],
  no_destination: ['whose rule has no folder', 'whose rule has no folder',
    'Its rule has no folder to send it to.', 'Their rules have no folder to send them to.'],
  family: ['kept with a file that stays', 'kept with files that stay',
    'It is kept together with {others}, so it stays too.', 'They are kept together with {others}, so they stay too.'],
  family_no_name: ['with no new name that fits the whole set', 'with no new name that fits the whole set',
    'Files kept together need names that fit them all in the folder they go to, so it stays.',
    'Files kept together need names that fit them all in the folder they go to, so they stay.'],
  put_back: ['put back where it was', 'put back where they were',
    'A file kept together with it could not move, so it went back.',
    'Files kept together with them could not move, so they went back.'],
  saved_page: ['saved web page', 'saved web pages',
    'It needs the folder beside it, so both stay where they are.',
    'They need the folders beside them, so all of them stay where they are.'],
  saved_page_folder: ['kept with a saved web page', 'kept with a saved web page',
    'The page cannot show without it, so it stays where it is.',
    'The page cannot show without what is saved beside it, so they stay where they are.'],
  unreadable: ['that could not be read', 'that could not be read',
    'FrostSweep could not read it, so it stays where it is.', 'FrostSweep could not read them, so they stay where they are.'],
  filtered: ['left out by your options', 'left out by your options',
    'Your options leave it out of this plan.', 'Your options leave them out of this plan.'],
  reserved_name: ['with a name Windows cannot use', 'with a name Windows cannot use',
    'Windows reads its name as another name, so FrostSweep leaves it alone.',
    'Windows reads their names as other names, so FrostSweep leaves them alone.'],
  destination_unusable: ['whose folder cannot be used', 'whose folder cannot be used',
    'The folder its rule sends it to cannot be used, so it stays.',
    'The folder their rule sends them to cannot be used, so they stay.'],
  not_planned: ['that could not be planned', 'that could not be planned',
    'Something went wrong while FrostSweep planned it, so it stays.',
    'Something went wrong while FrostSweep planned them, so they stay.'],
  link_on_the_way: ['in a folder that is now a link', 'in a folder that is now a link',
    'A folder on its way was replaced by a link, so it stays.', 'A folder on their way was replaced by a link, so they stay.'],
  folder_replaced: ['in a folder that was replaced', 'in a folder that was replaced',
    'The folder being tidied was replaced after FrostSweep looked through it, so it stays.',
    'The folder being tidied was replaced after FrostSweep looked through it, so they stay.'],
  changed: ['changed after the plan was made', 'changed after the plan was made',
    'It needs a new plan before it can move.', 'They need a new plan before they can move.'],
  gone: ['no longer there', 'no longer there',
    'It was moved or removed after the plan was made.', 'They were moved or removed after the plan was made.'],
  name_taken: ['whose new name was taken', 'whose new name was taken',
    'Another file took its new name after the plan was made, so it stays.',
    'Other files took their new names after the plan was made, so they stay.'],
};

/**
 * A few of the names of a row: all of them when there are three or
 * fewer, else two and "and {k} more". Empty when the engine names none.
 */
export function exampleLine(names: string[], count: number, locale?: string): string {
  if (names.length === 0) return '';
  if (count <= 3) return names.slice(0, count).join(', ');
  return `${names.slice(0, 2).join(', ')} and ${formatCount(count - 2, locale)} more`;
}

// The files that keep others where they are: "movie.mkv, which stays", or a few of their names.
function keptWith(others: Set<string>, one: boolean, locale?: string): string {
  if (others.size === 0) return one ? 'a file that stays' : 'files that stay';
  if (others.size === 1) return `${[...others][0]}, which stays`;
  const names = [...others].slice(0, 2);
  const more = others.size - 2;
  return `${joinAnd(more > 0 ? [...names, `${formatCount(more, locale)} more`] : names)}, which stay`;
}

/**
 * "Stay where they are": a row per kind, in a fixed order, then a row for each
 * sentence this page does not know. Every row that stays is in one of them, and the files the
 * filters left out in the last but one, so the rows add up to all that stays. The engine does not name those
 * files, so their row has no names. service names what syncs the folder, for "4 only in OneDrive".
 * targets is where the plan's files go (see stayKindOf).
 */
export function stayRows(
  folder: string, skipped: PlanSkip[], filteredOut: number, computer: string, locale?: string, service?: string,
  targets?: Set<string>,
): StayRow[] {
  const found = new Map<string, {
    kind: StayKind; reason: string; count: number; rules: Set<string>; others: Set<string>;
    list: { name: string; line: string }[];
  }>();
  for (const s of skipped) {
    const kind = stayKindOf(s, targets);
    // A sentence nobody knows yet is a row of its own, in the engine's words.
    const key = kind === 'other' ? `other:${s.reason}` : kind;
    let row = found.get(key);
    if (!row) found.set(key, row = { kind, reason: s.reason, count: 0, rules: new Set(), others: new Set(), list: [] });
    row.count += 1;
    const name = visible(relativeTo(folder, s.source));
    // What makes a folder a project or an app, such as .git: only the sentence of the engine says it
    const why = kind === 'project' || kind === 'app' ? /\((.+)\)$/.exec(s.reason)?.[1] : undefined;
    row.list.push({ name, line: !why ? name : kind === 'project' ? `${name}, which holds ${why}` : `${name} (${why})` });
    // "Category 'books' has no destination folder" is the only place that names the rule.
    const rule = kind === 'no_destination' ? /^Category '(.+)' has no destination folder/.exec(s.reason)?.[1] : undefined;
    if (rule) row.rules.add(categoryLabel(rule));
    // "Kept with a file it belongs with (movie.mkv)": only the sentence names the file that stays.
    const other = kind === 'family' ? /\((.+)\)$/.exec(s.reason)?.[1] : undefined;
    if (other) row.others.add(visible(other));
  }
  if (filteredOut > 0) {
    found.set('filtered', { kind: 'filtered', reason: '', count: filteredOut, rules: new Set(), others: new Set(), list: [] });
  }
  const order = (kind: StayKind) => STAY_KINDS.indexOf(kind);
  // Map keeps the order rows were found in, so the rows of unknown sentences keep it among themselves.
  return [...found].sort(([, a], [, b]) => order(a.kind) - order(b.kind)).map(([key, row]) => {
    const one = row.count === 1;
    let label: string;
    let why: string;
    if (row.kind === 'other') {
      label = 'for another reason';
      why = !row.reason ? `FrostSweep leaves ${one ? 'it' : 'them'} alone.`
        : /[.!?]$/.test(row.reason) ? row.reason : `${row.reason}.`;
    } else {
      const words = STAY_ROW_WORDS[row.kind];
      label = words[one ? 0 : 1];
      if (row.kind === 'cloud' && service) label = `only in ${service}`;
      // A function, because $& and the like in a file's name would mean something in a plain text.
      why = words[one ? 2 : 3].replace('{computer}', computer).replace('{others}', () => keptWith(row.others, one, locale));
      if (row.kind === 'no_destination' && row.rules.size > 0) {
        const rules = [...row.rules];
        why = `The ${joinAnd(rules)} ${rules.length === 1 ? 'rule has' : 'rules have'} no folder, so ${one ? 'it stays' : 'they stay'}.`;
      }
    }
    const list = row.list.sort((a, b) => compareNames(a.name, b.name));
    return {
      key, kind: row.kind, count: row.count, label: `${formatCount(row.count, locale)} ${label}`, why,
      examples: exampleLine(list.slice(0, 3).map(x => x.name), row.count, locale),
      list: list.length > 3 || list.some(x => x.line !== x.name) ? list.map(x => x.line) : [],
    };
  });
}

/** What find looks in: each row's name as the plan shows it, in lower case, made once per plan. */
export interface FindIndex {
  groups: { folder: string; items: PlanItem[]; texts: string[] }[];
  stay: { rows: PlanSkip[]; texts: string[] };
}

export function findIndex(folder: string, groups: MoveGroup[], skipped: PlanSkip[]): FindIndex {
  // A file whose name was taken can be found by its new name too.
  const text = (item: PlanItem) => {
    const shown = relativeTo(folder, item.source).toLowerCase();
    return item.renamed ? `${shown}\n${nameOf(item.target).toLowerCase()}` : shown;
  };
  return {
    groups: groups.map(g => ({ folder: g.folder, items: g.items, texts: g.items.map(text) })),
    stay: { rows: skipped, texts: skipped.map(s => relativeTo(folder, s.source).toLowerCase()) },
  };
}

/** The rows find matched: those of each group that has any, by its folder, and those that stay. */
export interface Found {
  groups: Map<string, { items: PlanItem[]; size: number }>;
  stay: PlanSkip[];
  count: number;
}

/** Every row whose name holds the words, whatever their case. */
export function findInPlan(index: FindIndex, query: string): Found {
  const q = query.trim().toLowerCase();
  const groups = new Map<string, { items: PlanItem[]; size: number }>();
  let count = 0;
  for (const g of index.groups) {
    const items: PlanItem[] = [];
    let size = 0;
    g.texts.forEach((t, i) => {
      if (!t.includes(q)) return;
      items.push(g.items[i]);
      size += g.items[i].size;
    });
    if (items.length > 0) groups.set(g.folder, { items, size });
    count += items.length;
  }
  const stay = index.stay.rows.filter((_, i) => index.stay.texts[i].includes(q));
  return { groups, stay, count: count + stay.length };
}

/** The status line of find: "4 files match.", or that none does. */
export function findStatus(query: string, count: number, locale?: string): string {
  if (count === 0) return `No file in this plan matches "${query.trim()}".`;
  return `${countFiles(count, locale)} ${count === 1 ? 'matches' : 'match'}.`;
}

/** A rule's name as people read it. The engine keeps 'setup_files' for 'Setup Files'. */
export function categoryLabel(name: string): string {
  // Each letter that starts a word. One after an apostrophe goes on with it: "Kid's", not "Kid'S"
  return name.replace(/_/g, ' ').replace(/(?<![\p{L}\p{M}]|\p{L}['’])\p{L}/gu, c => c.toUpperCase());
}

/** The name as the backend stores it: 'Setup Files' is 'setup_files'. */
export function categoryKey(name: string): string {
  return name.trim().toLowerCase().split(/\s+/).join('_');
}

/** Why a new rule cannot have this key, or null. The backend refuses the same on save. */
export function categoryNameProblem(key: string, taken: string[]): string | null {
  if (!key) return 'Give the rule a name.';
  if (taken.includes(key)) return `There is already a rule called "${categoryLabel(key)}".`;
  // The settings file keeps each destination under '<name>_location'.
  if (key.endsWith('_location')) return `"${categoryLabel(key)}" cannot be used as a rule name.`;
  // The default folder is Downloads/<name>. These names would lead out of it.
  if (/[/\\:]/.test(key) || /^\.+$/.test(key)) {
    return `"${categoryLabel(key)}" cannot be used as a rule name. A name cannot hold /, \\ or :, or be only dots.`;
  }
  return null;
}
