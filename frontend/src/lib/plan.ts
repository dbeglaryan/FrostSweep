import type { LeftAlone, Plan, PlanItem, PlanSkip } from '../types';
// The .ts ending lets the unit tests load this module in Node.
import { countFiles, countFolders, formatCount, joinAnd } from './format.ts';

export interface PlanGroup {
  category: string;
  items: PlanItem[];
  size: number;
  folders: string[];
}

export function folderOf(path: string): string {
  return path.slice(0, Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')));
}

/** One group per category, largest first. */
export function groupPlan(items: PlanItem[]): PlanGroup[] {
  const groups = new Map<string, { items: PlanItem[]; size: number; folders: Set<string> }>();
  for (const item of items) {
    let g = groups.get(item.category);
    if (!g) groups.set(item.category, g = { items: [], size: 0, folders: new Set() });
    g.items.push(item);
    g.size += item.size;
    g.folders.add(folderOf(item.target));
  }
  return [...groups].map(([category, g]) => ({ category, ...g, folders: [...g.folders] }))
    .sort((a, b) => b.items.length - a.items.length);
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

// The engine names each reason in a sentence. Until it also sends a code (E1 in section 12 of the
// design), the start of the sentence decides the reason. Each entry also says, in plain words, why
// one such file stays.
const SENTENCES: { match: RegExp; reason: StayReason; why: (m: RegExpExecArray, s: PlanSkip) => string }[] = [
  {
    match: /^Project folder, kept whole(?: \((.+)\))?$/, reason: 'project',
    why: m => `Project folder${m[1] ? ` (it holds ${m[1]})` : ''}. Kept whole, so what is inside still works.`,
  },
  {
    match: /^App folder, kept whole(?: \((.+)\))?$/, reason: 'app',
    why: m => `App${m[1] ? ` (${m[1]})` : ''}. Moving an app can stop it from starting.`,
  },
  { match: /^Unfinished download/, reason: 'unfinished', why: () => 'Unfinished download. It can move once it finishes.' },
  { match: /^Link\b/, reason: 'shortcut', why: () => 'Shortcut or link. It points somewhere else.' },
  { match: /^(Hidden|Special file)\b/, reason: 'hidden', why: () => 'Hidden or system file. Your computer uses it.' },
  // FrostSweep's own copy of a file that was moving when it stopped. Undo uses it.
  { match: /^A scratch copy of FrostSweep/, reason: 'hidden', why: () => 'A copy FrostSweep keeps while it moves a file.' },
  { match: /^Cloud-only file/, reason: 'cloud', why: () => 'Only in the cloud. It is not on this computer.' },
  {
    match: /^System, program or app data folder/, reason: 'protected',
    why: () => 'Protected folder. Your computer needs the files in it.',
  },
  { match: /^Already in the right folder/, reason: 'in_place', why: () => 'Already in the right folder.' },
  {
    match: /^Identical copy/, reason: 'identical',
    why: (_, s) => (s.match ? `An exact copy is already there: ${s.match}` : 'An exact copy is already there.'),
  },
  { match: /^Type in no category/, reason: 'no_rule', why: () => 'No rule says where it goes, so it stays.' },
  {
    match: /^Category '(.+)' has no destination folder/, reason: 'no_rule',
    why: m => `The ${categoryLabel(m[1])} rule has no folder, so it stays.`,
  },
  { match: /^(Could not be read|Cannot be read)/, reason: 'unreadable', why: () => 'FrostSweep could not read it.' },
  { match: /^Its destination folder cannot be used/, reason: 'other', why: () => 'The folder of its rule cannot be used.' },
  { match: /^Could not be planned/, reason: 'other', why: () => 'FrostSweep could not plan it.' },
  // Found while moving: the plan no longer fit this file.
  { match: /^No longer there/, reason: 'other', why: () => 'It is no longer there.' },
  { match: /^Changed after the plan was made/, reason: 'other', why: () => 'It changed after the plan was made.' },
  {
    match: /^Its new name was taken after the plan was made/, reason: 'other',
    why: (_, s) => `Its new name was taken after the plan was made${s.match ? `: ${s.match}` : '.'}`,
  },
];

function sentenceOf(reason: string) {
  for (const entry of SENTENCES) {
    const m = entry.match.exec(reason);
    if (m) return { entry, m };
  }
  return null;
}

export function stayReasonOf(reason: string): StayReason {
  return sentenceOf(reason)?.entry.reason ?? 'other';
}

/** Why one file or folder stays, in plain words. A sentence nobody knows yet is shown as it is. */
export function describeSkip(s: PlanSkip): string {
  const found = sentenceOf(s.reason);
  if (found) return found.entry.why(found.m, s);
  return s.match ? `${s.reason}: ${s.match}` : s.reason;
}

// The codes the scan uses for what it leaves alone (FS-T3).
const LEFT_ALONE_REASONS: Record<string, StayReason> = {
  project: 'project', app: 'app', link: 'shortcut', system: 'protected', hidden: 'hidden', special: 'hidden',
  unfinished: 'unfinished', 'cloud-only': 'cloud', unreadable: 'unreadable', 'unknown type': 'no_rule',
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
    const reason = stayReasonOf(s.reason);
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
