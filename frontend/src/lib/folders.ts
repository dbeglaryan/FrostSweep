// The folders the Tidy page offers: Downloads and Desktop from the desktop app, and the folders
// looked through lately (sections 5.1 and 5.5 of the design).
//
// Runtime imports name the .ts file, so the unit tests can load this module in Node.
import { baseName } from './errors.ts';

/** A folder the desktop app knows by name, and the service that syncs it, if one does. */
export interface KnownFolder {
  path: string;
  synced: string | null;  // such as "OneDrive"
}

export interface KnownFolders {
  downloads: KnownFolder | null;
  desktop: KnownFolder | null;
}

// A Windows path compares without case, and either slash, as the file system does.
const windowsPath = (p: string) => /^[a-zA-Z]:[\\/]|^\\\\/.test(p);
function normal(p: string): string {
  const trimmed = p.length > 1 ? p.replace(/[\\/]+$/, '') || p : p;
  return windowsPath(p) ? trimmed.replace(/\//g, '\\').toLowerCase() : trimmed;
}

/** Whether two paths name the same folder, as far as the text can tell. */
export function samePath(a: string, b: string): boolean {
  return normal(a) === normal(b);
}

/** Whether path is root or a folder inside it. */
export function isInside(path: string, root: string): boolean {
  const p = normal(path);
  const r = normal(root);
  if (p === r) return true;
  const sep = windowsPath(root) ? '\\' : '/';
  return p.startsWith(r.endsWith(sep) ? r : r + sep);
}

/** The service that syncs path, if path is in a synced known folder. */
export function syncedBy(path: string, known: KnownFolders | null): string | null {
  for (const f of [known?.downloads, known?.desktop]) {
    if (f?.synced && isInside(path, f.path)) return f.synced;
  }
  return null;
}

/** "C:\Users\you\OneDrive\Desktop, synced with OneDrive", or the path alone. */
export function pathLine(path: string, synced: string | null): string {
  return synced ? `${path}, synced with ${synced}` : path;
}

// How many folders "Recent folders" keeps (section 5.5), and how many Welcome adds (section 5.1).
export const RECENT_LIMIT = 5;
export const WELCOME_RECENT = 3;

/** The folder just looked through first, each folder once, at most five. */
export function addRecent(list: string[], folder: string): string[] {
  return [folder, ...list.filter(f => !samePath(f, folder))].slice(0, RECENT_LIMIT);
}

// The page keeps its own list, because looking through a folder is now making its plan, and the
// file service only adds a folder to its own list when it is looked through the old way.
const KEY = 'frostsweep-recent-folders';

type Store = Pick<Storage, 'getItem' | 'setItem'>;

/** The list kept on this computer, or null if none was ever kept, so the file service's can seed it. */
export function readRecent(storage?: Store): string[] | null {
  try {
    // Even reading localStorage can throw when storage is blocked, so it happens in here.
    const raw = (storage ?? globalThis.localStorage)?.getItem(KEY);
    if (raw == null) return null;
    const list: unknown = JSON.parse(raw);
    return Array.isArray(list) ? list.filter((f): f is string => typeof f === 'string' && f !== '').slice(0, RECENT_LIMIT) : [];
  } catch {
    return null;
  }
}

export function saveRecent(list: string[], storage?: Store): void {
  try {
    (storage ?? globalThis.localStorage)?.setItem(KEY, JSON.stringify(list.slice(0, RECENT_LIMIT)));
  } catch {
    // Storage can be full or turned off. The list then lasts until the window closes.
  }
}

/** One choice of the Welcome question. */
export interface FolderChoice {
  path: string;
  name: string;
  line: string;  // the full path, and the service that syncs it
}

/**
 * Downloads, Desktop, then up to three recent folders not already listed (section 5.1). Without
 * the desktop app the page does not know Downloads or Desktop, so only recent folders are offered.
 */
export function welcomeChoices(known: KnownFolders | null, recent: string[]): FolderChoice[] {
  const choices: FolderChoice[] = [];
  for (const [name, f] of [['Downloads', known?.downloads], ['Desktop', known?.desktop]] as const) {
    if (f) choices.push({ path: f.path, name, line: pathLine(f.path, f.synced) });
  }
  const others = recent.filter(r => !choices.some(c => samePath(c.path, r))).slice(0, WELCOME_RECENT);
  for (const path of others) choices.push({ path, name: baseName(path), line: pathLine(path, syncedBy(path, known)) });
  return choices;
}

/** "Recent folders" of the Change folder menu (section 5.5): up to five, each with its full path. */
export function recentChoices(recent: string[], known: KnownFolders | null): FolderChoice[] {
  return recent.slice(0, RECENT_LIMIT).map(path => ({ path, name: baseName(path), line: pathLine(path, syncedBy(path, known)) }));
}

/** The choice that starts selected: the most recent folder, else Downloads, else none. */
export function firstChoice(choices: FolderChoice[], recent: string[]): string | null {
  const latest = recent[0];
  const listed = latest ? choices.find(c => samePath(c.path, latest)) : undefined;
  return listed?.path ?? choices[0]?.path ?? null;
}
