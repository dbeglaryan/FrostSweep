// A run as the page shows it: the plan that is reviewed, the files that move, the receipt, and Undo. All
// counts come from the file service: while files move from the job it is doing, and at the end from
// the reply of the run itself.
//
// Runtime imports name the .ts file, so the unit tests can load this module in Node.
import type { JobStatus } from '../api/client.ts';
import type { FolderCount, OrganizeResult, Plan, PlanItem, UndoResult, UndoRun } from '../types';
import { baseName, describeNotDone, movedApart, notMoved, undoNotDone, type NotDone, type Problem } from './errors.ts';
import { countFiles, countFolders, formatCount, formatWhen, fullStop, visible } from './format.ts';
import { folderOf, moveGroups, planCounts, reasonsLine, type MoveGroup, type PlanCounts } from './plan.ts';

/**
 * What the plan dialog shows. 'out-of-date' is a plan that can no longer run, so only a new one can
 * be reviewed. While files move or the run stops, only the end of the run leads on.
 */
export type Phase = 'review' | 'moving' | 'stopping' | 'done' | 'stopped' | 'out-of-date';

// --- While files move ---

/** "Moving 128 of 212 files": the file it has come to. Before the first one, only how many there are. */
export function movingTitle(job: JobStatus | null, files: number | null, locale?: string): string {
  if (job && job.current > 0 && job.total !== null) return `Moving ${formatCount(job.current, locale)} of ${countFiles(job.total, locale)}`;
  return files === null ? 'Moving files' : `Moving ${countFiles(files, locale)}`;
}

/** The files a job is done with. The one it has come to is not among them yet. */
export function doneCount(job: JobStatus | null): number {
  return Math.max(0, (job?.current ?? 0) - 1);
}

/** "127 of 212 files done", for the progress of the run. A file is done when it moved, or stayed with a reason. */
export function doneLine(job: JobStatus | null, files: number, locale?: string): string {
  return `${formatCount(doneCount(job), locale)} of ${countFiles(job?.total ?? files, locale)} done`;
}

/** How much of the run is done, from 0 to 1. */
export function doneShare(job: JobStatus | null): number {
  return job?.total ? doneCount(job) / job.total : 0;
}

/** The most squares a run is drawn with. More are too small to see, and too many to draw. */
export const MOST_SQUARES = 320;

/**
 * The squares of a run of `total` files. One square is 1, 2, 5, 10, 20, 50, 100 and so on files: the
 * first of these that needs no more than MOST_SQUARES. A square is full once all its files are done.
 * `now` is the one with the file on its way, or -1 before the first file.
 */
export function squaresOf(done: number, total: number, started: boolean): { step: number; count: number; full: number; now: number } {
  let step = 1;
  for (let i = 1; Math.ceil(total / step) > MOST_SQUARES; i++) step = [1, 2, 5][i % 3] * 10 ** Math.floor(i / 3);
  const count = Math.ceil(total / step);
  const full = done >= total ? count : Math.floor(done / step);
  return { step, count, full, now: started && full < count ? full : -1 };
}

/** "One square is 20 files.", under the squares. */
export function squareLine(step: number, locale?: string): string {
  return `One square is ${step === 1 ? 'one file' : countFiles(step, locale)}.`;
}

// Where each file of a plan is in it, and the places of the files of each folder, in order. Made once
// for a plan: the page asks for them three times a second, and a plan can have 100,000 files.
const placesKept = new WeakMap<PlanItem[], { at: Map<string, number>; inFolder: Map<string, number[]> }>();

function placesIn(items: PlanItem[]) {
  let kept = placesKept.get(items);
  if (kept) return kept;
  kept = { at: new Map(), inFolder: new Map() };
  for (let i = 0; i < items.length; i++) {
    if (!kept.at.has(items[i].source)) kept.at.set(items[i].source, i);
    const folder = folderOf(items[i].target);
    const places = kept.inFolder.get(folder);
    if (places) places.push(i); else kept.inFolder.set(folder, [i]);
  }
  placesKept.set(items, kept);
  return kept;
}

/** How many of these places, which are in order, come before this one. */
function countBefore(places: number[], place: number): number {
  let low = 0;
  let high = places.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (places[middle] < place) low = middle + 1; else high = middle;
  }
  return low;
}

/**
 * The place of the job's file in the plan, or -1. The run counts only the files that can still move
 * when it starts, so its count is no place in the plan. It says a name that cannot be written as
 * text in another way, and then the count is the best there is.
 */
function placeOf(items: PlanItem[], job: JobStatus | null): number {
  if (!job || job.current === 0) return -1;
  const at = job.file === null ? undefined : placesIn(items).at.get(job.file);
  return at ?? Math.min(job.current, items.length) - 1;
}

/** The file on its way, or null before the first one. */
export function itemOf(items: PlanItem[], job: JobStatus | null): PlanItem | null {
  return items[placeOf(items, job)] ?? null;
}

export interface GroupProgress {
  done: number;     // the files of the group the run is done with
  started: boolean; // the run has come to it
}

/** How far each group of the plan is, in the order of the groups. The run takes the files in the order of the plan. */
export function groupProgress(items: PlanItem[], groups: MoveGroup[], job: JobStatus | null): GroupProgress[] {
  const place = placeOf(items, job);
  if (place < 0) return groups.map(() => ({ done: 0, started: false }));
  const { inFolder } = placesIn(items);
  const now = folderOf(items[place].target);
  return groups.map(g => {
    const done = countBefore(inFolder.get(g.folder) ?? [], place);
    return { done, started: g.folder === now || done > 0 };
  });
}

/** "33 of 54 done", or "Waiting" before the run comes to the group. */
export function groupState({ done, started }: GroupProgress, files: number, locale?: string): string {
  return started ? `${formatCount(done, locale)} of ${formatCount(files, locale)} done` : 'Waiting';
}

/** The line under the title: which file is on its way, and where to when the plan says so. */
export function nowMoving(job: JobStatus | null, item: PlanItem | null, destination: string | null, stopping: boolean): string {
  const name = job?.file ? baseName(job.file) : null;
  if (stopping) {
    // Files kept together are never split, so the run finishes the set.
    return name === null ? 'Finishing the current file, then stopping.'
      : `Finishing ${name}${item?.unit ? ' and the files kept together with it' : ''}, then stopping.`;
  }
  if (name === null) return 'Large files can take a while. Nothing is replaced or deleted.';
  return destination ? `Now moving ${name} to ${destination}.` : `Now moving ${name}.`;
}

/** What Stop does. Escape says the same, because Stop is the only way out while files move. */
export const STOP_LINE = 'Stop waits for the current file. Moved files can be put back later.';

/** What Stop does while files go back, and what the person must not do meanwhile. */
export const UNDO_STOP_LINE = 'Stop waits for the current file. Do not move these files by hand until it has finished.';

/** "Putting back 12 of 40 files" */
export function puttingBackTitle(job: JobStatus | null, files: number | null, locale?: string): string {
  if (job && job.current > 0 && job.total !== null) return `Putting back ${formatCount(job.current, locale)} of ${countFiles(job.total, locale)}`;
  return files === null ? 'Putting files back' : `Putting back ${countFiles(files, locale)}`;
}

/** The line under that title: which file is on its way back. */
export function nowPuttingBack(job: JobStatus | null, stopping: boolean): string {
  if (stopping) return nowMoving(job, null, null, true);
  return job?.file ? `Now putting back ${baseName(job.file)}.` : 'Nothing is replaced or deleted.';
}

/** What looking through a folder or for copies has done so far, or null before the first count. */
export function lookedLine(job: JobStatus | null, locale?: string): string | null {
  // One that was told to stop is the last look, not the one on screen
  if (!job || job.cancelled || job.current === 0) return null;
  if (job.total === null) return `Looked at ${countFiles(job.current, locale)} so far.`;
  return `Compared ${formatCount(doneCount(job), locale)} of ${countFiles(job.total, locale)} so far.`;
}

/**
 * Stop the job of this kind, by its id. The request that starts a job can still be on its way, so
 * this asks again while `wanted` says that somebody waits for the job. False if it ended by itself.
 */
export async function stopJob(
  service: { getJob: () => Promise<JobStatus>; cancelJob: (id: string) => Promise<{ cancelled: boolean }> },
  kind: JobStatus['kind'], wanted: () => boolean, wait: (ms: number) => Promise<void>,
): Promise<boolean> {
  while (wanted()) {
    const job = await service.getJob();
    if (job.kind === kind && job.id !== null) return (await service.cancelJob(job.id)).cancelled;
    await wait(200);
  }
  return false;
}

// --- The receipt ---

export interface Receipt {
  folder: string;
  started: string | Date;     // when the run started
  stopped: boolean;           // Stop left files behind
  moved: number | null;       // null when the page cannot know: another window started the run
  // the files that moved, by folder. Of a run from its record, how many. null when the page lost the plan
  groups: MoveGroup[] | FolderCount[] | null;
  left: number;               // the files the run did not come to, or that its record says stayed
  missed: NotDone[];          // the files that could not move, each with why
  apart: string[];            // moved, though the files they are kept together with did not
  stay: PlanCounts | null;    // what the plan left where it was
  past?: boolean;             // of a run from the history: what it left behind can be anywhere by now
}

/** The receipt of a run, from its own reply. */
export function receiptOf(plan: Plan, result: OrganizeResult, started: string | Date): Receipt {
  const moved = new Set(result.moves.map(([source]) => source));
  return {
    folder: plan.folder, started, stopped: result.stopped === true, moved: result.total_moved,
    groups: moveGroups(plan.items.filter(i => moved.has(i.source))),
    left: result.skipped.slice(plan.skipped.length).filter(s => s.code === 'stopped').length,
    missed: notMoved(result, plan), apart: movedApart(result), stay: planCounts(plan),
  };
}

/** What the page keeps of a run while files move, so that it knows the run again after it is loaded again. */
export interface RunMark {
  before: string | null;  // the run that could be undone before this one
  folder: string;
}

/**
 * The receipt of a run whose reply the page did not get, because it was loaded again meanwhile. The
 * record of the run says how many files moved, and Save receipt lists them. `run` is the run that can
 * be undone now, and `mark` tells whether it is this one: when no file moved, it is still the one before.
 */
export function receiptFromRecord(run: UndoRun | null, mark: RunMark | null, total: number | null, stopped: boolean): Receipt {
  const known = mark !== null;
  const mine = known && run !== null && run.id !== mark.before ? run : null;
  const moved = !known ? null : mine ? mine.moved ?? mine.count : 0;
  return {
    folder: mark?.folder ?? '', started: mine?.started ?? new Date(),
    stopped: stopped && moved !== null && total !== null && moved < total,
    moved, groups: null, left: total === null || moved === null ? 0 : Math.max(0, total - moved), missed: [], apart: [], stay: null,
  };
}

/**
 * The run that puts back what this receipt is about, or null when there is none. A run that moved
 * nothing leaves an older run as the latest one, and Undo in its receipt would put back other files.
 */
export function undoIdOf(receipt: Receipt, mark: RunMark | null, latest: UndoRun | null | undefined): string | null {
  return (receipt.moved ?? 0) > 0 && mark !== null && latest && latest.id !== mark.before ? latest.id : null;
}

// Kept for this window only, and only until it closes.
function keep(key: string, value: object | null) {
  try {
    if (value) window.sessionStorage.setItem(key, JSON.stringify(value)); else window.sessionStorage.removeItem(key);
  } catch {
    // Without storage, a page that is loaded again only says that FrostSweep has finished
  }
}

function kept(key: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(window.sessionStorage.getItem(key) ?? 'null');
    return typeof value === 'object' && value !== null ? value as Record<string, unknown> : null;
  } catch {
    return null;
  }
}

const RUN_MARK = 'frostsweep-run';
const UNDO_MARK = 'frostsweep-undo';

export const saveRunMark = (mark: RunMark | null) => keep(RUN_MARK, mark);

export function readRunMark(): RunMark | null {
  const { before, folder } = kept(RUN_MARK) ?? {};
  return (typeof before === 'string' || before === null) && typeof folder === 'string' ? { before, folder } : null;
}

/** The same for an Undo: the run whose files go back. */
export interface UndoMark {
  id: string;
  folder: string;
}

export const saveUndoMark = (mark: UndoMark | null) => keep(UNDO_MARK, mark);

export function readUndoMark(): UndoMark | null {
  const { id, folder } = kept(UNDO_MARK) ?? {};
  return typeof id === 'string' && typeof folder === 'string' ? { id, folder } : null;
}

export function receiptTitle(r: Receipt, locale?: string): string {
  if (r.moved === null) return 'FrostSweep has finished moving files';
  if (r.moved === 0) return r.stopped ? 'Stopped before any file moved' : 'No file moved';
  return r.stopped ? `Stopped after ${countFiles(r.moved, locale)}` : `Moved ${countFiles(r.moved, locale)}`;
}

/** Under the title: when, from where, and what Stop left behind. */
export function receiptText(r: Receipt, now: Date = new Date(), locale?: string): string {
  if (r.moved === null) return 'Another window started this run, so this one cannot say how each file went.';
  const from = fullStop(`${formatWhen(r.started, now, { start: true, locale })}${r.folder ? `, from ${r.folder}` : ''}`);
  if (!r.stopped) {
    // From the record of the run, only the number of the files that stayed is known
    const lost = r.left > 0 ? ` ${countFiles(r.left, locale)} did not move.` : '';
    return `${from}${lost} Nothing was replaced or deleted.`;
  }
  const moved = r.moved === 0 ? '' : ` ${countFiles(r.moved, locale)} moved before you pressed Stop.`;
  const left = r.left === 0 ? '' : r.past ? ` ${countFiles(r.left, locale)} did not move.`
    : ` ${formatCount(r.left, locale)} did not move and ${r.left === 1 ? 'is' : 'are'} still in ${r.folder ? baseName(r.folder) : 'the folder'}.`;
  return `${from}${moved}${left}`;
}

/** "53 stayed where they were: 3 project folders and 50 already in place.", as the plan said. '' when none did. */
export function stayedLine(c: PlanCounts | null, locale?: string): string {
  if (!c || c.stay === 0) return '';
  const head = c.stay === 1 ? '1 stayed where it was' : `${formatCount(c.stay, locale)} stayed where they were`;
  return `${head}, as the plan said: ${reasonsLine(c.reasons, locale, c.service)}.`;
}

/** The notice about files that moved without the ones they are kept together with, or null. */
export function apartNotice(names: string[], locale?: string): { title: string; text: string } | null {
  if (names.length === 0) return null;
  const one = names.length === 1;
  return {
    title: one ? `${names[0]} moved without a file it is kept together with.`
      : `${countFiles(names.length, locale)} moved without files they are kept together with.`,
    text: `The other file could not move, and FrostSweep could not put ${one ? 'this one' : 'these'} back. Undo tries once more.`,
  };
}

/** "12 of them are back where they were.", when Undo put some of the files back since. '' when it did not. */
export function putBackLine(back: number, locale?: string): string {
  return back === 0 ? '' : back === 1 ? '1 of them is back where it was.' : `${formatCount(back, locale)} of them are back where they were.`;
}

/** How many files went to this folder of the receipt. */
export function filesIn(group: MoveGroup | FolderCount): number {
  return 'files' in group ? group.files : group.items.length;
}

/** What a screen reader hears when the run ends. */
export function receiptWords(r: Receipt): string {
  return `${receiptTitle(r)}. ${receiptText(r)}`;
}

// --- The last run ---

/** What the page knows of the last run beyond what can still go back: its receipt, and the files Undo put back. */
export interface LastRun {
  receipt: Receipt | null;  // null after a restart, until it is read from the record
  moved: number | null;     // how many files the run moved, or null when the file service does not say
  back: number;             // how many of them Undo put back
}

/** Whether Stop ended this run before it came to every file, as far as the page or its record knows. */
export function wasStopped(run: UndoRun, { receipt }: LastRun): boolean {
  return receipt ? receipt.stopped : (run.not_reached ?? 0) > 0;
}

/**
 * "Moved 211 files from Downloads into 6 folders. 1 file did not move.", on the last-run card. What the
 * plan left alone is not in it: that "stays", as the plan and the receipt say.
 */
export function lastRunLine(run: UndoRun, last: LastRun, locale?: string): string {
  const { receipt, moved, back } = last;
  if (moved === null) return `${countFiles(run.count, locale)} moved from ${baseName(run.folder)} can go back.`;
  const folders = receipt?.groups ? ` into ${countFolders(receipt.groups.length, locale)}` : '';
  // Of the files the plan was to move. One that is gone is not there to move.
  const missed = receipt ? receipt.left + receipt.missed.filter(d => d.cause !== 'gone').length : run.stayed ?? 0;
  return [
    `Moved ${countFiles(moved, locale)} from ${baseName(run.folder)}${folders}.`,
    missed > 0 && `${wasStopped(run, last) ? 'You stopped the run, and ' : ''}${countFiles(missed, locale)} did not move.`,
    back > 0 && `${formatCount(back, locale)} ${back === 1 ? 'is' : 'are'} back, and ${formatCount(run.count, locale)} can still go back.`,
  ].filter(Boolean).join(' ');
}

// --- Undo ---

/**
 * What the Undo dialog shows: the question, the files that go back, Stop until the file on its way
 * is back, and what came of it. An Undo that did not start goes back to the question.
 */
export type UndoPhase = 'ask' | 'back' | 'stopping' | 'done';

/** The Undo dialog: the run it is about, and how far it is. */
export interface UndoState {
  phase: UndoPhase;
  run: UndoRun | null;        // null when another window started it
  files: number | null;       // how many files go back
  problem: Problem | null;    // why none went back
  report: UndoReport | null;  // what came of the last press of Put back
  changed: boolean;           // files went back with any press, so the folder is looked through again
}

/** The question about this run. */
export function undoAsked(run: UndoRun): UndoState {
  return { phase: 'ask', run, files: run.count, problem: null, report: null, changed: false };
}

/** Put back was pressed, maybe once more in the same dialog. */
export function undoStarted(before: UndoState | null, run: UndoRun): UndoState {
  return { ...undoAsked(run), phase: 'back', changed: before?.changed ?? false };
}

/** The Undo came to an end. */
export function undoEnded(state: UndoState, report: UndoReport): UndoState {
  return { ...state, phase: 'done', problem: null, report, changed: state.changed || report.changed };
}

/** The Undo did not start, so the question is asked again. */
export function undoRefused(state: UndoState, problem: Problem): UndoState {
  return { ...state, phase: 'ask', problem, report: null };
}

/** The folder to look through once the dialog closes, whichever way it closes, or null when nothing went back. */
export function changedFolder(state: UndoState | null): string | null {
  return state?.changed && state.run ? state.run.folder : null;
}

/** "Put 211 files back?" and what will happen, for the question. */
export function undoQuestion({ count, folder }: Pick<UndoRun, 'count' | 'folder'>, locale?: string): { title: string; text: string } {
  return {
    title: `Put ${countFiles(count, locale)} back?`,
    text: `${count === 1 ? 'It goes back to where it was' : 'They go back to where they were'} in ${folder}. If a newer file now has the same name, FrostSweep keeps both.`,
  };
}

/** What Undo did: how many files went back, the newer files it kept, and what is still to go back. */
export interface UndoReport {
  title: string;
  text: string;
  all: boolean;         // every file is back
  changed: boolean;     // files went back, so what was known of the folder is no longer true
  left: number;         // the files that can still go back
  kept: { title: string; text: string; list: string[]; path: string } | null;  // newer files that had the old name
  notBack: NotDone[];   // the files that did not go back, each with why
}

/** "28 files are still to go back." */
function stillLeft(n: number, locale?: string): string {
  return `${countFiles(n, locale)} ${n === 1 ? 'is' : 'are'} still to go back.`;
}

export function undoReport(result: UndoResult, folder: string, locale?: string): UndoReport {
  const { success, conflicts, remaining } = result;
  const stopped = result.stopped === true;
  if (success === 0 && result.failed === 0 && !stopped) {
    return {
      title: 'There is nothing to put back', text: 'These files are back already, or no longer where FrostSweep moved them.',
      all: false, changed: false, left: 0, kept: null, notBack: [],
    };
  }
  const all = result.failed === 0 && !stopped;
  const back = success === 0 ? ''
    : success === 1 ? `1 file is back where it was in ${folder}.`
      : `${all && success === 2 ? 'Both files' : `${all ? 'All ' : ''}${countFiles(success, locale)}`} are back where they were in ${folder}.`;
  const first = conflicts[0];
  return {
    title: stopped ? success === 0 ? 'Stopped before any file went back' : `Stopped after ${countFiles(success, locale)}`
      : success === 0 ? 'No file was put back' : `Put back ${countFiles(success, locale)}`,
    text: [back, stopped && remaining > 0 && stillLeft(remaining, locale)].filter(Boolean).join(' '),
    all, changed: success > 0, left: remaining,
    notBack: undoNotDone(result.errors, result.not_put_back),
    kept: !first ? null : {
      title: `${conflicts.length === 1 ? '1 newer file was' : `${formatCount(conflicts.length, locale)} newer files were`} kept.`,
      text: conflicts.length === 1
        ? `A newer ${baseName(first.original_path)} was already in ${baseName(folderOf(first.original_path))}, so the one put back is called ${baseName(first.restored_as)}.`
        : 'Newer files already had the old names, so the ones put back have new names.',
      list: conflicts.length === 1 ? [] : conflicts.map(c => `${visible(c.original_path)} is now called ${baseName(c.restored_as)}.`),
      path: first.restored_as,
    },
  };
}

/**
 * The same when the page did not get the reply, because it was loaded again or the answer was lost.
 * The record only tells what can still go back. `latest` is the run that can be undone now, or
 * undefined when the file service could not say, and `mark` is the run whose files went back.
 */
export function undoFromRecord(mark: UndoMark | null, latest: UndoRun | null | undefined, locale?: string): UndoReport {
  const left = mark && latest?.id === mark.id ? latest.count : 0;
  return {
    title: 'FrostSweep has finished putting files back',
    text: mark === null ? 'Another window started this, so this one cannot say how each file went.'
      : latest === undefined ? `Look in ${mark.folder} to see which files are back.`
        : left > 0 ? stillLeft(left, locale)
          : `No file of this run is left to put back in ${mark.folder}.`,
    all: false, changed: mark !== null, left, kept: null, notBack: [],
  };
}

/** One line for each file that could not go back. */
export function notBackLines(list: NotDone[]): string[] {
  return list.map(d => describeNotDone(d, true));
}
