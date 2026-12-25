// The words and the order of the Duplicates page: a report of exact copies. It has no React, and its
// runtime imports name the .ts file, so the unit tests can load it in Node.
import type { DuplicateReport } from '../types';
import { baseName } from './errors.ts';
import { countFiles, countItems, extraCopiesUse, formatCount, formatSize, plural } from './format.ts';

/** Files with the same content. */
export interface CopySet {
  key: string;
  name: string;
  paths: string[];
  space: number | null;  // what the copies after the first use, or null when no size is known
}

/**
 * The sets, the most space first. A set goes by the shortest of its names, which is the one before
 * a browser or a file manager added " (1)" or " - Copy" to it.
 */
export function copySets(report: DuplicateReport): CopySet[] {
  return Object.entries(report.content_duplicates).map(([key, paths]) => {
    const size = report.files?.[paths[0]]?.size;
    return {
      key,
      name: paths.map(baseName).reduce((best, name) => (name.length < best.length ? name : best)),
      paths,
      space: size === undefined ? null : size * (paths.length - 1),
    };
  }).sort((a, b) => (b.space ?? 0) - (a.space ?? 0));
}

/** "4 files have exact copies.", and "The extra copies use 296 MB." or '' when no size is known. */
export function copiesSentences(sets: CopySet[], wasted: number | undefined, locale?: string): [string, string] {
  const extra = sets.reduce((n, set) => n + set.paths.length - 1, 0);
  const have = sets.length > 1 ? 'have exact copies' : extra > 1 ? 'has exact copies' : 'has an exact copy';
  const space = wasted === undefined ? ''
    : `${extra === 1 ? 'The extra copy uses' : 'The extra copies use'} ${formatSize(wasted, locale)}.`;
  return [`${countFiles(sets.length, locale)} ${have}.`, space];
}

/** Both sentences in one, for a screen reader. */
export function copiesTitle(sets: CopySet[], wasted: number | undefined, locale?: string): string {
  return copiesSentences(sets, wasted, locale).filter(Boolean).join(' ');
}

/** "3 copies · 2 extra copies use 186 MB" */
export function setLine({ paths, space }: CopySet, locale?: string): string {
  const copies = plural(paths.length, 'copy', 'copies', locale);
  return space === null ? copies : `${copies} · ${extraCopiesUse(paths.length - 1, locale)} ${formatSize(space, locale)}`;
}

export function noneTitle(folder: string): string {
  return `No copies found in ${baseName(folder)}.`;
}

/** "Looked at 265 items, including subfolders." */
export function lookedAt(checked: number, recursive: boolean, locale?: string): string {
  return `Looked at ${countItems(checked, locale)}, ${recursive ? 'including' : 'not including'} subfolders.`;
}

/** The notice about files that could not be compared, or null when all were. */
export function unreadNotice(count: number, locale?: string): { title: string; text: string } | null {
  if (count === 0) return null;
  const one = count === 1;
  return {
    title: `${countFiles(count, locale)} could not be read.`,
    text: `${one ? 'It' : 'They'} may be open in another program, need a permission, or have changed meanwhile. `
      + `If ${one ? 'it has' : 'they have'} copies, they are not listed.`,
  };
}

/** What a screen reader hears when the report comes while another view is open. */
export function reportWords(report: DuplicateReport, folder: string, locale?: string): string {
  const sets = copySets(report);
  const unread = unreadNotice(report.unreadable?.length ?? 0, locale);
  return [sets.length > 0 ? copiesTitle(sets, report.summary.wasted_bytes, locale) : noneTitle(folder), unread?.title]
    .filter(Boolean).join(' ');
}

/** The button that opens the folder of a file with the file selected. */
export function showLabel(platform: string): string {
  return platform === 'darwin' ? 'Show in Finder' : 'Show in folder';
}

/** The line under the list. A browser cannot show a file in its folder, so there it offers the path. */
export function copiesFootnote(platform: string, canShow: boolean, wasted: number | undefined, locale?: string): string {
  const how = canShow ? `use ${showLabel(platform)} and delete it there` : 'copy its path, open its folder and delete it there';
  // Some drives let copies share their space, so removing them can free less.
  const most = wasted === undefined ? '' : ` Removing every extra copy frees at most ${formatSize(wasted, locale)}.`;
  return `Largest first. To remove a copy, ${how}.${most}`;
}

/** Why a file was not shown in its folder, under its path. */
export function notShown(answer: 'gone' | 'cannot', path: string): string {
  return answer === 'gone'
    ? `${baseName(path)} is no longer there. Look for copies again to see what is there now.`
    : `FrostSweep cannot show this file. Open its folder yourself: ${path}`;
}

/** "Showing 200 of 950 copies." */
export function showingCopies(shown: number, total: number, locale?: string): string {
  return `Showing ${formatCount(shown, locale)} of ${plural(total, 'copy', 'copies', locale)}.`;
}
