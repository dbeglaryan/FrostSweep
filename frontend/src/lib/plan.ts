import type { LeftAlone, Plan, PlanItem, PlanSkip } from '../types';
// The .ts ending lets the unit tests load this module in Node.
import { countFiles, countFolders, formatCount, formatSize, joinAnd } from './format.ts';

export function folderOf(path: string): string {
  return path.slice(0, Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')));
}

// The name of a file, after its folder.
function nameOf(path: string): string {
  return path.slice(Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1);
}

/** The files that go into one folder, and the rules that send them there (section 5.8). */
export interface MoveGroup {
  folder: string;
  categories: string[];  // most files first; almost always one
  items: PlanItem[];     // in the order of the plan
  size: number;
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
    items: g.items,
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
 * Why something stays where it is, in the order the reasons line names them (section 5.3 of the
 * design). The last three are not in that list, so they come after it.
 */
export const STAY_ORDER = [
  'project', 'app', 'unfinished', 'shortcut', 'hidden', 'cloud', 'protected', 'in_place', 'identical',
  'no_rule', 'unreadable', 'filtered', 'other',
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
  no_rule: ['that fits no rule', 'that fit no rule'],
  unreadable: ['that could not be read', 'that could not be read'],
  filtered: ['left out by the filters', 'left out by the filters'],
  other: ['for another reason', 'for other reasons'],
};

/**
 * The rows of "Stay where they are" in the plan (section 5.8): finer than the reasons line, so that
 * each code of the engine (E1) has its own words. A few codes that mean the same to a person share
 * a row. They come in the order of the reason each counts as. 'other' is a row whose code and
 * sentence are both new to this page.
 */
export const STAY_KINDS = [
  'project', 'app', 'unfinished', 'shortcut', 'hidden', 'scratch_copy', 'cloud', 'protected', 'in_place',
  'identical', 'no_rule', 'no_destination', 'unreadable', 'filtered', 'reserved_name', 'destination_unusable',
  'not_planned', 'link_on_the_way', 'folder_replaced', 'changed', 'gone', 'name_taken', 'other',
] as const;
export type StayKind = typeof STAY_KINDS[number];

// The reason of the reasons line that each row counts as.
const KIND_REASONS: Record<StayKind, StayReason> = {
  project: 'project', app: 'app', unfinished: 'unfinished', shortcut: 'shortcut',
  hidden: 'hidden', scratch_copy: 'hidden', cloud: 'cloud', protected: 'protected', in_place: 'in_place',
  identical: 'identical', no_rule: 'no_rule', no_destination: 'no_rule', unreadable: 'unreadable',
  filtered: 'filtered', reserved_name: 'other', destination_unusable: 'other', not_planned: 'other',
  link_on_the_way: 'other', folder_replaced: 'other', changed: 'other', gone: 'other', name_taken: 'other',
  other: 'other',
};

// The code the engine gives each row that stays (E1 in section 12 of the design). The code decides,
// because the sentence beside it may be reworded. A hidden file, one marked as a system file, and a
// device or pipe are all files the computer uses.
const CODE_KINDS = new Map<string, StayKind>([
  ['project', 'project'], ['app', 'app'], ['unfinished', 'unfinished'], ['shortcut', 'shortcut'],
  ['hidden', 'hidden'], ['system', 'hidden'], ['special', 'hidden'], ['scratch_copy', 'scratch_copy'],
  ['cloud_only', 'cloud'], ['protected', 'protected'], ['in_place', 'in_place'], ['identical', 'identical'],
  ['no_rule', 'no_rule'], ['no_destination', 'no_destination'], ['unreadable', 'unreadable'],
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

/** Which row of "Stay where they are" a row that stays is in: by its code, else by its sentence. */
export function stayKindOf(s: Pick<PlanSkip, 'reason' | 'code'>): StayKind {
  const byCode = s.code ? CODE_KINDS.get(s.code) : undefined;
  return byCode ?? SENTENCES.find(([match]) => match.test(s.reason))?.[1] ?? 'other';
}

/** Why a row stays: by its code when the engine sends a known one, else by its sentence. */
export function stayReasonOf(reason: string, code?: string | null): StayReason {
  return KIND_REASONS[stayKindOf({ reason, code: code ?? undefined })];
}

// The words the scan counts what it leaves alone by (FS-T3). They are the keys of its counts.
const LEFT_ALONE_REASONS: Record<string, StayReason> = {
  project: 'project', app: 'app', link: 'shortcut', system: 'protected', hidden: 'hidden', special: 'hidden',
  unfinished: 'unfinished', 'cloud-only': 'cloud', unreadable: 'unreadable', 'unknown type': 'no_rule',
  'reserved name': 'other',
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
 * "3 project folders, 2 unfinished downloads, 1 shortcut, 39 already in place and 2 that fit no
 * rule": reasons with no items are left out, and the last two are joined with "and".
 */
export function reasonsLine(counts: StayCounts, locale?: string): string {
  return joinAnd(STAY_ORDER.filter(r => (counts[r] ?? 0) > 0).map(r => {
    const n = counts[r]!;
    return `${formatCount(n, locale)} ${STAY_WORDS[r][n === 1 ? 0 : 1]}`;
  }));
}

export interface PlanCounts {
  move: number;     // m: the files that move
  folders: number;  // f: the folders they go into
  stay: number;     // s: the items that stay. A folder kept whole is one item.
  total: number;    // N: every item of the folder, m + s
  reasons: StayCounts;
}

/**
 * The counting rule of section 5.3: N = m + s, always. A file the filters left out stays where it
 * is too, so it is one of s.
 */
export function planCounts(plan: Pick<Plan, 'items' | 'skipped' | 'filtered_out'>): PlanCounts {
  const reasons: StayCounts = {};
  for (const s of plan.skipped) {
    const reason = stayReasonOf(s.reason, s.code);
    reasons[reason] = (reasons[reason] ?? 0) + 1;
  }
  if (plan.filtered_out > 0) reasons.filtered = plan.filtered_out;
  const move = plan.items.length;
  const stay = plan.skipped.length + plan.filtered_out;
  return {
    move, stay, total: move + stay, reasons,
    folders: new Set(plan.items.map(i => folderOf(i.target))).size,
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
  return `${head}: ${reasonsLine(c.reasons, locale)}.`;
}

/** The sentence beside the plan's buttons: "212 files will move. 53 stay where they are." */
export function planFooter(c: PlanCounts, locale?: string): string {
  const move = c.move === 0 ? 'Nothing will move.' : `${countFiles(c.move, locale)} will move.`;
  if (c.stay === 0) return move;
  return `${move} ${c.stay === 1 ? '1 stays where it is.' : `${formatCount(c.stay, locale)} stay where they are.`}`;
}

// --- The plan dialog (section 5.8) ---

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
 * The groups that start open: every one when the plan lists 100 rows or fewer, else only the first
 * (section 5.8). Files the filters leave out are no rows, so they do not count.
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

/** What a line in the Details column of a file is about. More come with the sorting details (E4). */
export type DetailKind = 'renamed';

export interface RowDetail {
  kind: DetailKind;
  text: string;
}

/**
 * The Details of a file that moves: at most two lines, in the order of section 5.8. The engine says
 * only whether its name was taken yet, so "Name taken" is the one line until the sorting details
 * come (E4 in section 12): what is kept together, a synced folder or another drive it leaves, what
 * its content is, and the site it came from.
 */
export function rowDetails(item: PlanItem): RowDetail[] {
  const details: RowDetail[] = [];
  if (item.renamed) details.push({ kind: 'renamed', text: `Name taken. It will be called ${nameOf(item.target)}` });
  return details.slice(0, 2);
}

/** One row of "Stay where they are": how many, what they are, why they stay and a few names. */
export interface StayRow {
  key: string;
  kind: StayKind;
  count: number;
  label: string;     // "3 project folders"
  why: string;       // "Kept whole, so what is inside still works."
  examples: string;  // "website-draft, budget-app and 1 more", or '' when the engine names none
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
  no_rule: ['that fits no rule', 'that fit no rule',
    'No rule says where it goes, so it stays.', 'No rule says where they go, so they stay.'],
  no_destination: ['whose rule has no folder', 'whose rule has no folder',
    'Its rule has no folder to send it to.', 'Their rules have no folder to send them to.'],
  unreadable: ['that could not be read', 'that could not be read',
    'FrostSweep could not read it, so it stays where it is.', 'FrostSweep could not read them, so they stay where they are.'],
  filtered: ['left out by the filters', 'left out by the filters',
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
 * A few of the names of a row, as the design shows them: all of them when there are three or
 * fewer, else two and "and {k} more". Empty when the engine names none.
 */
export function exampleLine(names: string[], count: number, locale?: string): string {
  if (names.length === 0) return '';
  if (count <= 3) return names.slice(0, count).join(', ');
  return `${names.slice(0, 2).join(', ')} and ${formatCount(count - 2, locale)} more`;
}

/**
 * "Stay where they are" (section 5.8): a row per kind, in a fixed order, then a row for each
 * sentence this page does not know. Every row that stays is in one of them, and the files the
 * filters left out in the last but one, so the rows add up to s. The engine does not name those
 * files, so their row has no names.
 */
export function stayRows(
  folder: string, skipped: PlanSkip[], filteredOut: number, computer: string, locale?: string,
): StayRow[] {
  const found = new Map<string, { kind: StayKind; reason: string; count: number; names: string[]; rules: Set<string> }>();
  for (const s of skipped) {
    const kind = stayKindOf(s);
    // A sentence nobody knows yet is a row of its own, in the engine's words.
    const key = kind === 'other' ? `other:${s.reason}` : kind;
    let row = found.get(key);
    if (!row) found.set(key, row = { kind, reason: s.reason, count: 0, names: [], rules: new Set() });
    row.count += 1;
    if (row.names.length < 3) row.names.push(relativeTo(folder, s.source));
    // "Category 'books' has no destination folder" is the only place that names the rule.
    const rule = kind === 'no_destination' ? /^Category '(.+)' has no destination folder/.exec(s.reason)?.[1] : undefined;
    if (rule) row.rules.add(categoryLabel(rule));
  }
  if (filteredOut > 0) found.set('filtered', { kind: 'filtered', reason: '', count: filteredOut, names: [], rules: new Set() });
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
      why = words[one ? 2 : 3].replace('{computer}', computer);
      if (row.kind === 'no_destination' && row.rules.size > 0) {
        const rules = [...row.rules];
        why = `The ${joinAnd(rules)} ${rules.length === 1 ? 'rule has' : 'rules have'} no folder, so ${one ? 'it stays' : 'they stay'}.`;
      }
    }
    return {
      key, kind: row.kind, count: row.count, label: `${formatCount(row.count, locale)} ${label}`, why,
      examples: exampleLine(row.names, row.count, locale),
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
  return name.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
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
