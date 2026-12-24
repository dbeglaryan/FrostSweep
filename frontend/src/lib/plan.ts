import type { PlanItem, PlanSkip } from '../types';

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

export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) { value /= 1024; unit++; }
  return `${value.toFixed(value < 10 ? 1 : 0)} ${units[unit]}`;
}

export function countFiles(n: number): string {
  return `${n.toLocaleString('en-US')} ${n === 1 ? 'file' : 'files'}`;
}

/** For rows that can be files or whole folders, such as a project kept whole. */
export function countItems(n: number): string {
  return `${n.toLocaleString('en-US')} ${n === 1 ? 'item' : 'items'}`;
}

/** Why a file stays, with the other copy or the taken name when there is one. */
export function describeSkip(s: PlanSkip): string {
  return s.match ? `${s.reason}: ${s.match}` : s.reason;
}

export function categoryLabel(name: string): string {
  return name.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
}

/** The name as the backend stores it: 'Setup Files' is 'setup_files'. */
export function categoryKey(name: string): string {
  return name.trim().toLowerCase().split(/\s+/).join('_');
}

/** Why a new category cannot have this key, or null. The backend refuses the same on save. */
export function categoryNameProblem(key: string, taken: string[]): string | null {
  if (!key) return 'Enter a name.';
  if (taken.includes(key)) return `"${categoryLabel(key)}" already exists.`;
  // The settings file keeps each destination under '<name>_location'.
  if (key.endsWith('_location')) return `"${categoryLabel(key)}" cannot be used as a category name.`;
  // The default folder is Downloads/<name>. These names would lead out of it.
  if (/[/\\:]/.test(key) || /^\.+$/.test(key)) {
    return `"${categoryLabel(key)}" cannot be used as a category name. A name cannot hold /, \\ or :, or be only dots.`;
  }
  return null;
}
