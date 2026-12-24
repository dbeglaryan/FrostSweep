// History as the page shows it: the state of each run, where a moved file is now, and the receipt of a
// run from its record. All of it comes from the file service, which keeps the records.
//
// Runtime imports name the .ts file, so the unit tests can load this module in Node.
import type { HistoryFile, HistoryRun, RunRecord, UndoRun } from '../types';
import { baseName } from './errors.ts';
import { countFiles, formatCount, formatWhen, plural } from './format.ts';
import { folderOf } from './plan.ts';
import type { Receipt } from './run.ts';

/** How many files a search brings at once, and adds with each "Show more". */
export const FOUND_PAGE = 50;
/** The id of the field, which Ctrl+F puts the focus in. */
export const HISTORY_FIELD = 'history-query';
/** The page searches this long after the last key. */
export const SEARCH_DELAY_MS = 200;

export interface RunState {
  words: string;
  done: boolean;          // files of the run are where it put them, and none went back yet
  button: string | null;  // what puts its files back, or null when none can go back
}

/** What a run still can do, in words, as a state is never a colour alone. */
export function runState(run: HistoryRun, now: Date = new Date(), locale?: string): RunState {
  if (run.back === 0 && run.can_go_back > 0) return { words: 'Can be undone', done: true, button: 'Undo all…' };
  if (run.back === 0) {
    return { words: run.moved === 1 ? 'Its file is no longer there' : 'Its files are no longer there', done: false, button: null };
  }
  if (run.back === run.moved) {
    // Records of earlier versions do not say when
    return { words: run.put_back ? `Put back ${formatWhenOn(run.put_back, now, locale)}` : 'Put back', done: false, button: null };
  }
  return {
    words: `Partly put back: ${formatCount(run.back, locale)} of ${formatCount(run.moved, locale)}`,
    done: false, button: run.can_go_back > 0 ? 'Put back the rest…' : null,
  };
}

// "on 10 Dec 2026, 18:52", but "today at 18:52"
function formatWhenOn(when: string, now: Date, locale?: string): string {
  const words = formatWhen(when, now, { locale });
  return /^\d/.test(words) ? `on ${words}` : words;
}

/** "Downloads · 211 moved, 1 stayed" */
export function runLine(run: HistoryRun, locale?: string): string {
  return `${baseName(run.folder)} · ${formatCount(run.moved, locale)} moved${run.stayed ? `, ${formatCount(run.stayed, locale)} stayed` : ''}`;
}

/** The heading over what a search found: "3 files match "invoice"". */
export function foundLine(query: string, total: number, more: boolean, locale?: string): string {
  if (total === 0) return `No moved file matches "${query}".`;
  return `${more ? 'More than ' : ''}${countFiles(total, locale)} ${total === 1 && !more ? 'matches' : 'match'} "${query}"`;
}

/** The lines under the name of a moved file: where it is now, and where it was. */
export function fileLines(file: HistoryFile, now: Date = new Date(), locale?: string): string[] {
  const moved = formatWhen(file.started, now, { locale });
  const was = `Was in ${folderOf(file.was)} · moved ${moved}`;
  // Its name can have changed, when the old one was taken
  const named = file.now && baseName(file.now) !== file.name ? `, called ${baseName(file.now)}` : '';
  const later = file.later_run ? formatWhen(file.later_run.started, now, { locale }) : '';
  switch (file.state) {
    case 'moved': return [`Now in ${folderOf(file.now!)}${named}`, was];
    case 'back': return [`Back in ${folderOf(file.now!)}${named}`, `Moved ${moved}, then put back`];
    case 'moved_again': return [
      file.now ? `Now in ${folderOf(file.now)}${named}` : `Moved on by the run of ${later}, or changed since`,
      `${was}${file.now ? `, and again ${later}` : ''}`,
    ];
    default: return [`No longer in ${folderOf(file.now!)}`, was];
  }
}

/** What tells a file of a run from any other. */
export const fileKey = (file: Pick<HistoryFile, 'run_id' | 'item'>) => `${file.run_id} ${file.item}`;

/** The run as Undo asks about it. */
export function undoRunOf(run: HistoryRun): UndoRun {
  return {
    id: run.id, started: run.started, folder: run.folder, count: run.can_go_back,
    moved: run.moved, back: run.back, stayed: run.stayed,
  };
}

/** The receipt of a run from its record, as after a restart. The record does not say what stayed and why. */
export function receiptOfRecord({ run, folders }: RunRecord): Receipt {
  return {
    folder: run.folder, started: run.started, stopped: false, moved: run.moved,
    groups: folders, left: run.stayed ?? 0, missed: [], apart: [], stay: null,
  };
}

/** What the page says once a file is back, also when a newer file had its name. */
export function putBackWords(name: string, restoredAs: string | null): string {
  return restoredAs
    ? `Put back ${name}. A newer file has that name, so it is now called ${baseName(restoredAs)}.` : `Put back ${name}.`;
}

/** The notice about records that cannot be read, or null when all can. */
export function unreadableNotice(count: number, computer: string): { title: string; text: string } | null {
  if (count === 0) return null;
  const one = count === 1;
  return {
    title: `${plural(count, 'record', 'records')} could not be read.`,
    text: `${one ? 'It is' : 'They are'} still on ${computer}, but the files of ${one ? 'that run' : 'those runs'} cannot be found or put back here.`,
  };
}
