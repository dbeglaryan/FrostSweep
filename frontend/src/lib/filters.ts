import type { CategoryData, FilterParams } from '../types';
// The .ts ending lets the unit tests load this module in Node.
import { formatCount, formatDay, formatNumber, fullStop, joinAnd, sentence } from './format.ts';
import { categoryLabel } from './plan.ts';

/** ".PDF, jpg .tmp" -> [".pdf", ".jpg", ".tmp"] */
export function parseExtensions(text: string): string[] {
  const parts = text.toLowerCase().split(/[\s,;]+/).filter(p => p !== '' && p !== '.');
  return [...new Set(parts.map(p => (p.startsWith('.') ? p : `.${p}`)))];
}

export const NO_TYPES = 'No file types are chosen, so nothing would move.';
export const NONE_OF_ONLY = 'None of the chosen file types is in "Only these file types", so nothing would move.';

/** The filters as a plan is asked for: the typed ones, and the rules whose files stay. */
export interface PlanFilters extends FilterParams {
  leave_categories?: string[];
}

/**
 * The typed filters joined with "File types to sort". A rule that is
 * not ticked keeps its files where they are. The file service is told the rule's name, not its file
 * types: it knows which rule each file goes with, also when the content decided it, and a Live Photo
 * goes with its photo. `problem` says why no plan can be made.
 */
export function ruleFilters(
  typed: FilterParams, rules: CategoryData[], leftOut: ReadonlySet<string>,
): { filters: PlanFilters; problem: string | null } {
  if (rules.length > 0 && rules.every(r => leftOut.has(r.name))) return { filters: { ...typed }, problem: NO_TYPES };
  // Only rules there are now: one that was deleted while it was not ticked has no name to send.
  const leave = rules.map(r => r.name).filter(name => leftOut.has(name));
  const filters: PlanFilters = { ...typed };
  if (leave.length > 0) filters.leave_categories = leave;

  // Each type goes to the first rule that lists it, as the engine sorts.
  const owner = new Map<string, string>();
  for (const rule of rules) {
    for (const ext of rule.extensions) {
      const type = ext.toLowerCase();
      if (!owner.has(type)) owner.set(type, rule.name);
    }
  }
  const never = new Set(typed.ext_blacklist ?? []);
  const stays = (type: string) => {
    if (never.has(type)) return true;
    const rule = owner.get(type);
    if (rule === undefined || !leftOut.has(rule)) return false;
    // "Only .gz" lets backup.tar.gz through, which goes with a ticked rule that lists .tar.gz.
    return ![...owner].some(([longer, name]) => longer !== type && longer.endsWith(type) && !leftOut.has(name));
  };
  const only = typed.ext_whitelist;
  const problem = only && only.length > 0 && only.every(stays) ? NONE_OF_ONLY : null;
  return { filters, problem };
}

/** How many of the typed filters are set: the dates, the sizes and the two lists of file types. */
export function filterCount(f: FilterParams): number {
  return [f.after_date, f.before_date, f.min_size_mb, f.max_size_mb].filter(v => v != null && v !== '').length
    + (f.ext_whitelist != null ? 1 : 0) + (f.ext_blacklist?.length ? 1 : 0);
}

/**
 * The choices behind the Options line, as the page keeps them. What happens to a file whose name
 * is taken is not one of them, because nothing is ever replaced: makePlan always asks for the same.
 */
export interface TidyOptions {
  recursive: boolean;
  filters: FilterParams;     // as typed
  leftOut: string[];         // the rules that are not ticked in "File types to sort"
  moveUnknown: boolean;      // the person chose to move files that fit no rule to Other
}

// Files that fit no rule stay where they are unless the person says otherwise, also in a run on one
// folder: nothing goes to a place nobody chose for it. Subfolders are in by default.
export const DEFAULT_OPTIONS: TidyOptions = { recursive: true, filters: {}, leftOut: [], moveUnknown: false };

/** The rule that files that fit no rule go with, when the person chooses to move them. */
export const OTHER_RULE = 'other_files';

/**
 * Whether files that fit no rule move, as the plan is asked for. Only when the person chose
 * it, never because of another option such as a run on one folder. They go with the Other Files
 * rule, so they stay when that rule is not ticked.
 */
export function moveUnknownFor(o: TidyOptions, ticked: readonly string[]): boolean {
  return o.moveUnknown && ticked.includes(OTHER_RULE);
}

/**
 * The summary on the Options line: "with subfolders, all file types, no filters", or
 * "without subfolders, 4 of 7 file types, 2 filters". A choice that is not the default is named too.
 */
export function optionsLine(o: TidyOptions, rules: CategoryData[], locale?: string): string {
  const ticked = rules.filter(r => !o.leftOut.includes(r.name)).length;
  const n = filterCount(o.filters);
  const parts = [
    o.recursive ? 'with subfolders' : 'without subfolders',
    ticked === rules.length ? 'all file types' : `${formatCount(ticked, locale)} of ${formatCount(rules.length, locale)} file types`,
    n === 0 ? 'no filters' : n === 1 ? '1 filter' : `${formatCount(n, locale)} filters`,
  ];
  if (o.moveUnknown) parts.push('files that fit no rule move to Other');
  return parts.join(', ');
}

/**
 * The rules that are not ticked, as a sentence for the plan: "Files of the Image and Setup Files
 * rules stay where they are." Empty when every rule is ticked.
 */
export function leftOutLine(leftOut: string[], rules: CategoryData[]): string {
  const names = rules.filter(r => leftOut.includes(r.name)).map(r => categoryLabel(r.name));
  if (names.length === 0) return '';
  return `Files of the ${joinAnd(names)} ${names.length === 1 ? 'rule stay' : 'rules stay'} where they are.`;
}

const typeList = (types: string[], joiner: 'and' | 'or') =>
  joiner === 'and' ? joinAnd(types) : types.length > 1 ? `${types.slice(0, -1).join(', ')} or ${types.at(-1)}` : types[0];

/**
 * The filters as one sentence for the plan, such as "Changed after December 1, 2026 and at least 1 MB."
 * Empty when none are set. The limits are inclusive, as the engine applies them.
 */
export function describeFilters(f: FilterParams, locale?: string): string {
  const parts: string[] = [];
  if (f.after_date) parts.push(`changed after ${formatDay(f.after_date, locale)}`);
  if (f.before_date) parts.push(`changed before ${formatDay(f.before_date, locale)}`);
  if (f.min_size_mb != null) parts.push(`at least ${formatNumber(f.min_size_mb, locale)} MB`);
  if (f.max_size_mb != null) parts.push(`at most ${formatNumber(f.max_size_mb, locale)} MB`);
  // An empty list of allowed types lets nothing through, while no list at all is no filter.
  if (f.ext_whitelist) parts.push(f.ext_whitelist.length > 0 ? `only ${typeList(f.ext_whitelist, 'and')} files` : 'no file types');
  if (f.ext_blacklist?.length) parts.push(`no ${typeList(f.ext_blacklist, 'or')} files`);
  return parts.length > 0 ? fullStop(sentence(joinAnd(parts))) : '';
}
