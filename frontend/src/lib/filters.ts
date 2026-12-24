import type { FilterParams } from '../types';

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
    problem = 'Select at least one file type.';
  } else if (selected.size > 0 && selected.size < extensions.length) {
    const allowed = typed.ext_whitelist;
    filters.ext_whitelist = extensions.filter(e => selected.has(e) && (!allowed || allowed.includes(e)));
    if (filters.ext_whitelist.length === 0) {
      problem = 'No selected file type is in "Only these extensions".';
    }
  }
  return { filters, problem };
}

/** The filters in words, for the plan. Empty when none are set. */
export function describeFilters(f: FilterParams): string {
  const parts: string[] = [];
  if (f.ext_whitelist) parts.push(`only ${f.ext_whitelist.join(', ')}`);
  if (f.ext_blacklist) parts.push(`never ${f.ext_blacklist.join(', ')}`);
  if (f.min_size_mb != null) parts.push(`at least ${f.min_size_mb} MB`);
  if (f.max_size_mb != null) parts.push(`at most ${f.max_size_mb} MB`);
  if (f.after_date) parts.push(`changed after ${f.after_date}`);
  if (f.before_date) parts.push(`changed before ${f.before_date}`);
  return parts.join('; ');
}
