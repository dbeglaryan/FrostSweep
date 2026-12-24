import type { Stats } from 'fs';
import { lstat } from 'fs/promises';
import * as path from 'path';

// "Show in folder" on the Duplicates page: opens the folder of a file with the file selected. The
// path comes from the page, so it is checked here, without trusting the page: only a plain file on
// this computer, named in full as the file service names it, is passed on. It is never opened.

/** 'gone' when nothing is there any more, 'cannot' for anything else that is not shown. */
export type Shown = 'shown' | 'gone' | 'cannot';

/**
 * The path as this system writes it, or null unless it names a place on this computer in full.
 * \\server\share is refused before anything touches it: Windows would send the person's sign-in to
 * that server. So are device names such as \\.\C:, a stream of a file, and a path with "..".
 */
export function localPath(value: unknown, platform: string): string | null {
  if (typeof value !== 'string' || value.includes('\0')) return null;
  if (platform !== 'win32') {
    return /^\/(?!\/)/.test(value) && !value.split('/').includes('..') ? path.posix.normalize(value) : null;
  }
  if (!/^[a-z]:[\\/]/i.test(value) || value.indexOf(':', 2) !== -1) return null;
  return value.split(/[\\/]/).includes('..') ? null : path.win32.normalize(value);
}

/**
 * Passes the file to `show`, if it is one the Duplicates page can have. The file service lists plain
 * files only and has followed every link on the way to them, so neither the file nor a folder above
 * it may be a link. The folders are looked at from the top down, and nothing past a link is touched.
 */
export async function showInFolder(
  value: unknown, platform: string, show: (file: string) => void,
  look: (file: string) => Promise<Pick<Stats, 'isFile' | 'isSymbolicLink'>> = lstat,
): Promise<Shown> {
  const file = localPath(value, platform);
  if (file === null) return 'cannot';
  const found = await lookAlong(file, platform, st => st.isFile(), look);
  if (found !== 'found') return found;
  show(file);
  return 'shown';
}

/**
 * Looks at a path from localPath from the top down, and at nothing past a link. 'found' when no part of
 * it is a link and `wanted` takes what is at its end.
 */
export async function lookAlong<T extends Pick<Stats, 'isSymbolicLink'> = Stats>(
  end: string, platform: string, wanted: (found: T) => boolean,
  look: (step: string) => Promise<T> = lstat as unknown as (step: string) => Promise<T>,
): Promise<'found' | 'gone' | 'cannot'> {
  const p = platform === 'win32' ? path.win32 : path.posix;
  const steps = [end];
  while (p.dirname(steps[0]) !== steps[0]) steps.unshift(p.dirname(steps[0]));
  try {
    for (const step of steps) {
      const found = await look(step);
      if (found.isSymbolicLink()) return 'cannot';
      if (step === end && !wanted(found)) return 'cannot';
    }
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    return code === 'ENOENT' || code === 'ENOTDIR' ? 'gone' : 'cannot';
  }
  return 'found';
}
