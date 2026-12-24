import { realpath } from 'fs/promises';
import * as path from 'path';
import { isInside } from './folders';
import { localPath, lookAlong } from './show';

// "Open folder" in the receipt: opens a folder that the last run moved files into. The path comes from
// the page, so it is checked here, without trusting the page. The backend says which folders the
// rules send files to, and a run moves files nowhere else.

/** 'gone' when nothing is there any more, 'cannot' for anything else that is not opened. */
export type Opened = 'opened' | 'gone' | 'cannot';

// Folders that open as something else than a list of files: a macOS app or document that is really a
// folder, and a Windows folder with a class id in its name, such as "x.{2559a1f3-...}".
const NOT_A_LIST: Record<string, RegExp> = { darwin: /\.[a-z][a-z0-9]*$/i, win32: /\.\{[0-9a-f-]+\}$/i };

/**
 * Passes the folder to `open` if it is a plain folder on this computer, named in full, with no link on
 * the way, and it is the folder of a rule or inside one. `ruleFolders` asks for those of the settings,
 * and gives none when there is no run whose files can be put back.
 */
export async function openFolder(
  value: unknown, platform: string, ruleFolders: () => Promise<unknown[]>, open: (folder: string) => Promise<string>,
  real: (folder: string) => Promise<string> = realpath,
): Promise<Opened> {
  const folder = localPath(value, platform);
  if (folder === null) return 'cannot';
  const p = platform === 'win32' ? path.win32 : path.posix;
  if (NOT_A_LIST[platform]?.test(p.basename(folder))) return 'cannot';
  if (!await goesThere(folder, platform, ruleFolders, real)) return 'cannot';
  const found = await lookAlong(folder, platform, st => st.isDirectory());
  if (found !== 'found') return found;
  // With a slash at the end it can only be a folder: Windows could take C:\Images for C:\Images.exe
  return await open(folder.endsWith(p.sep) ? folder : folder + p.sep) === '' ? 'opened' : 'cannot';
}

async function goesThere(
  folder: string, platform: string, ruleFolders: () => Promise<unknown[]>, real: (folder: string) => Promise<string>,
): Promise<boolean> {
  let rules: unknown[];
  try {
    rules = await ruleFolders();
  } catch {
    return false;  // the backend does not answer
  }
  for (const rule of rules) {
    const written = localPath(rule, platform);
    if (written === null) continue;  // such as one on a server, which is not touched here
    if (isInside(folder, written, platform)) return true;
    // A run follows a link that the rule's own folder goes through, so files are at its end
    const end = await real(written).catch(() => null);
    if (end !== null && isInside(folder, end, platform)) return true;
  }
  return false;
}
