import type { FilterParams } from '../types';
// The .ts ending lets the unit tests load this module in Node.
import { formatDay, formatNumber, joinAnd, sentence } from './format.ts';

/** ".PDF, jpg .tmp" -> [".pdf", ".jpg", ".tmp"] */
export function parseExtensions(text: string): string[] {
  const parts = text.toLowerCase().split(/[\s,;]+/).filter(p => p !== '' && p !== '.');
  return [...new Set(parts.map(p => (p.startsWith('.') ? p : `.${p}`)))];
}

/** Join the typed filters with the file type buttons. `problem` says why no plan can be made. */
export function effectiveFilters(
  typed: FilterParams, extensions: string[], selected: Set<string>,
): { filters: FilterParams; problem: string | null } {
  const filters = { ...typed };
  let problem: string | null = null;
  if (extensions.length > 0 && selected.size === 0) {
    problem = 'No file types are chosen, so nothing would move.';
  } else if (selected.size > 0 && selected.size < extensions.length) {
    const allowed = typed.ext_whitelist;
    filters.ext_whitelist = extensions.filter(e => selected.has(e) && (!allowed || allowed.includes(e)));
    if (filters.ext_whitelist.length === 0) {
      problem = 'None of the chosen file types is in "Only these file types", so nothing would move.';
    }
  }
  return { filters, problem };
}

const typeList = (types: string[], joiner: 'and' | 'or') =>
  joiner === 'and' ? joinAnd(types) : types.length > 1 ? `${types.slice(0, -1).join(', ')} or ${types.at(-1)}` : types[0];

/**
 * The filters as one sentence for the plan, such as "Changed after 1 Dec 2026 and at least 1 MB."
 * Empty when none are set. The limits are inclusive, as the engine applies them.
 */
export function describeFilters(f: FilterParams, locale?: string): string {
  const parts: string[] = [];
  if (f.after_date) parts.push(`changed after ${formatDay(f.after_date)}`);
  if (f.before_date) parts.push(`changed before ${formatDay(f.before_date)}`);
  if (f.min_size_mb != null) parts.push(`at least ${formatNumber(f.min_size_mb, locale)} MB`);
  if (f.max_size_mb != null) parts.push(`at most ${formatNumber(f.max_size_mb, locale)} MB`);
  // An empty list of allowed types lets nothing through, while no list at all is no filter.
  if (f.ext_whitelist) parts.push(f.ext_whitelist.length > 0 ? `only ${typeList(f.ext_whitelist, 'and')} files` : 'no file types');
  if (f.ext_blacklist?.length) parts.push(`no ${typeList(f.ext_blacklist, 'or')} files`);
  return parts.length > 0 ? `${sentence(joinAnd(parts))}.` : '';
}
