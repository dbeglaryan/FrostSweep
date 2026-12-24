import * as path from 'path';

// The folders the welcome page offers first (section 5.1 of the design): Downloads and Desktop, each
// with the service that syncs it, if there is one. This only reads paths that the system and the
// sync apps already name. It opens no folder and asks no network, so it is quick and safe to call.

export interface KnownFolder {
  path: string;
  synced: string | null;  // the service that syncs the folder, such as "OneDrive"
}

export interface KnownFolders {
  downloads: KnownFolder | null;
  desktop: KnownFolder | null;
}

type Env = Record<string, string | undefined>;
type PathName = 'home' | 'downloads' | 'desktop';

/** Where each sync service keeps its folder on this computer, as far as can be told without asking it. */
export function syncRoots(env: Env, home: string, platform: string): { root: string; service: string }[] {
  const p = platform === 'win32' ? path.win32 : path.posix;
  const roots: { root: string; service: string }[] = [];
  // The OneDrive app sets these for a personal account and for a work or school one. A desktop
  // moved into OneDrive keeps its path inside one of them.
  for (const name of ['OneDrive', 'OneDriveConsumer', 'OneDriveCommercial']) {
    const value = env[name];
    if (value && p.isAbsolute(value)) roots.push({ root: value, service: 'OneDrive' });
  }
  if (home && p.isAbsolute(home)) {
    roots.push({ root: p.join(home, 'Dropbox'), service: 'Dropbox' });
    roots.push({
      root: platform === 'darwin' ? p.join(home, 'Library', 'Mobile Documents', 'com~apple~CloudDocs') : p.join(home, 'iCloudDrive'),
      service: 'iCloud Drive',
    });
  }
  return roots;
}

/** Whether a path is a folder or inside it. Windows and macOS ignore case in names, so this does too. */
export function isInside(child: string, root: string, platform: string): boolean {
  const p = platform === 'win32' ? path.win32 : path.posix;
  const fold = (s: string) => (platform === 'win32' || platform === 'darwin' ? s.toLowerCase() : s);
  const rel = p.relative(fold(p.normalize(root)), fold(p.normalize(child)));
  return rel === '' || (!p.isAbsolute(rel) && rel.split(p.sep)[0] !== '..');
}

/**
 * Downloads and Desktop as the system names them. A folder the system cannot name is left out, and
 * the page then offers the others.
 */
export function knownFolders(getPath: (name: PathName) => string, env: Env, platform: string): KnownFolders {
  const read = (name: PathName): string | null => {
    try {
      const value = getPath(name);
      return typeof value === 'string' && value !== '' ? value : null;
    } catch {
      return null;
    }
  };
  const roots = syncRoots(env, read('home') ?? '', platform);
  const folder = (name: 'downloads' | 'desktop'): KnownFolder | null => {
    const value = read(name);
    if (value === null) return null;
    return { path: value, synced: roots.find(r => isInside(value, r.root, platform))?.service ?? null };
  };
  return { downloads: folder('downloads'), desktop: folder('desktop') };
}
