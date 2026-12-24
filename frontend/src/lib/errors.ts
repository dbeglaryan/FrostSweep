// What the page says when something does not work: the notice wording of sections 6.1 and 6.2 of
// the design. One bold sentence says what happened, one plain sentence what to do, and there is at
// most one action. The engine's own text is technical: it goes to the console, never to the page.
//
// Runtime imports name the .ts file, so the unit tests can load this module in Node.
import { ApiError } from '../api/client.ts';
import type { OrganizeResult, Plan } from '../types';
import { countFiles, formatCount, joinAnd } from './format.ts';
import { categoryLabel } from './plan.ts';

/** What the notice's button does. The page shows a button only for actions it can do yet. */
export type ProblemAction =
  | 'restart-service'  // Restart file service
  | 'choose-folder'    // Choose another folder…
  | 'review-again'     // Review a new plan
  | 'try-again'        // Try again
  | 'open-history'     // Open History
  | 'show-which'       // Show which: the files that did not move
  | 'show-in-folder';  // Show in folder: the one file that did not move

export type ProblemKind =
  | 'service' | 'protected' | 'missing' | 'folder-name' | 'busy' | 'out-of-date' | 'journal' | 'newer-run'
  | 'destination' | 'rule-name' | 'receipt' | 'not-moved' | 'not-put-back' | 'version' | 'other';

export interface Problem {
  kind: ProblemKind;
  tone: 'warn' | 'danger';
  title: string;  // the bold sentence: what happened
  text: string;   // the plain sentence: what to do
  action: { id: ProblemAction; label: string } | null;
  detail: string; // the technical text, for the console and "Copy details"
}

/** What the person was doing when it went wrong. */
export type Doing = 'connect' | 'look' | 'plan' | 'move' | 'undo' | 'copies' | 'save-rules' | 'receipt';

export interface ErrorContext {
  doing: Doing;
  folder?: string;  // the folder the request was about
}

const ACTIONS: Record<ProblemAction, string> = {
  'restart-service': 'Restart file service',
  'choose-folder': 'Choose another folder…',
  'review-again': 'Review a new plan',
  'try-again': 'Try again',
  'open-history': 'Open History',
  'show-which': 'Show which',
  'show-in-folder': 'Show in folder',
};

function problem(
  kind: ProblemKind, tone: Problem['tone'], title: string, text: string, action: ProblemAction | null, detail = '',
): Problem {
  return { kind, tone, title, text, action: action ? { id: action, label: ACTIONS[action] } : null, detail };
}

/** The last part of a path, for sentences that name a file or folder. */
export function baseName(path: string): string {
  const trimmed = path.replace(/[\\/]+$/, '');
  return trimmed.slice(Math.max(trimmed.lastIndexOf('/'), trimmed.lastIndexOf('\\')) + 1) || path;
}

/** "D:" for a Windows path, else null: other systems have no drive letters to name. */
export function driveOf(path: string): string | null {
  return /^([a-zA-Z]:)[\\/]/.exec(path)?.[1].toUpperCase() ?? null;
}

const NO_SPACE = /no space left|not enough space|disk is full|errno 28\b|winerror 112\b/i;
const NO_PERMISSION = /permission denied|access is denied|access denied|errno 13\b|winerror 5\b/i;

// The settings folder holds the undo record, so a path in the message names its drive.
function noSpaceText(message: string): string {
  const drive = driveOf(/'([a-zA-Z]:[\\/][^']*)'/.exec(message)?.[1] ?? '');
  return `There may be no free space on ${drive ?? 'the drive that holds the settings folder'}. Free some space, then try again.`;
}

// Until E10 gives error codes, the status and the start of the engine's message decide, as
// section 6.1 of the design says. Each test below names the code that will replace it.
const PROTECTED = /is a system, program or app data folder|^The root of the disk cannot be organized|' holds (Windows|your home folder)\./;
// One sentence of the engine for each rule whose folder cannot be used. Several are joined by spaces.
const DESTINATION = /(?:The|Windows reads the) destination of '(.+?)' (must not be in a system|cannot be checked|goes through a link|as another name|must be a full path|must be text|is not set to a full path)/g;

/** The notice when the file service does not answer. Without it no view works. */
export function serviceProblem(detail = ''): Problem {
  return problem('service', 'danger', "FrostSweep's file service is not running.",
    'Your files are safe. Restart the file service to continue.', 'restart-service', detail);
}

function protectedProblem(message: string, ctx: ErrorContext, detail: string): Problem {
  const path = /^'(.+?)' (is a system|holds )/.exec(message)?.[1] ?? ctx.folder ?? 'This folder';
  return problem('protected', 'danger', 'FrostSweep does not tidy system folders.',
    `${path} holds files your computer needs. Choose another folder.`, 'choose-folder', detail);
}

function missingProblem(path: string | undefined, detail: string): Problem {
  return problem('missing', 'danger', `${path || 'The folder'} is no longer there.`,
    'It may have been moved or renamed, or its drive is not connected. Choose another folder.', 'choose-folder', detail);
}

// The bold sentence for each kind of problem with the folder of a rule. A path that is not full
// can be typed again; any other folder has to be another one.
const DESTINATION_TITLES: Record<string, string> = {
  system: 'A rule cannot send files to a system folder.',
  check: 'FrostSweep cannot check the folder of a rule.',
  link: 'The folder of a rule goes through a link.',
  name: 'Windows reads the folder of a rule as another name.',
  path: 'The folder of a rule must be a full path.',
};
const DESTINATION_KINDS: Record<string, string> = {
  'must not be in a system': 'system', 'cannot be checked': 'check', 'goes through a link': 'link',
  'as another name': 'name', 'must be a full path': 'path', 'must be text': 'path', 'is not set to a full path': 'path',
};

function destinationProblem(message: string, ctx: ErrorContext, detail: string): Problem | null {
  const found = [...message.matchAll(DESTINATION)];
  if (found.length === 0) return null;
  const names = [...new Set(found.map(m => m[1]))];
  const rules = `the ${joinAnd(names)} ${names.length === 1 ? 'rule' : 'rules'}`;
  const kinds = [...new Set(found.map(m => DESTINATION_KINDS[m[2]]))];
  const title = kinds.length === 1 ? DESTINATION_TITLES[kinds[0]]
    : `The folders of ${formatCount(names.length)} rules cannot be used.`;
  const fix = kinds.length === 1 && kinds[0] === 'path'
    ? `Change the folder of ${rules} to a full path` : `Choose another folder for ${rules}`;
  // The run checks the folders again before the first file moves, and then moves none.
  const moved = ctx.doing === 'move' ? 'Nothing has moved. ' : '';
  return problem('destination', 'danger', title, `${moved}${fix}, then try again.`, null, detail);
}

function ruleNameProblem(message: string, detail: string): Problem | null {
  let m = /^'(.+?)' cannot be used as a category name\.( A name cannot hold)?/.exec(message);
  if (m) {
    return problem('rule-name', 'warn', `"${m[1]}" cannot be used as a rule name.`,
      m[2] ? 'A name cannot hold /, \\ or :, or be only dots. Rename the rule, then save again.'
        : 'Rename the rule, then save again.', null, detail);
  }
  if (/^A category needs a name\./.test(message)) {
    return problem('rule-name', 'warn', 'A rule has no name.', 'Give the rule a name, then save again.', null, detail);
  }
  m = /^There are two categories named '(.+?)'\./.exec(message);
  if (m) {
    return problem('rule-name', 'warn', `There are two rules called "${m[1]}".`,
      'Rename one of them, then save again.', null, detail);
  }
  m = /^Category '(.+?)' already exists\./.exec(message);
  if (m) {
    return problem('rule-name', 'warn', `There is already a rule called "${categoryLabel(m[1])}".`,
      'Choose another name.', null, detail);
  }
  return null;
}

function receiptProblem(status: number, message: string, detail: string): Problem | null {
  if (/^No log data to export/.test(message)) {
    return problem('receipt', 'warn', 'There is no run to save yet.',
      'Tidy a folder first. Then its receipt can be saved.', null, detail);
  }
  let m = /^Parent directory does not exist: (.+)$/.exec(message);
  if (m) {
    return problem('receipt', 'warn', `${m[1]} is no longer there.`,
      'Choose another place to save the receipt.', 'try-again', detail);
  }
  if (/^Export only supports/.test(message)) {
    return problem('receipt', 'warn', 'A receipt can only be saved as .csv, .json, .txt or .log.',
      'Choose a name that ends in .csv.', 'try-again', detail);
  }
  m = /^Permission denied writing to: (.+)$/.exec(message);
  if (status === 403 && m) {
    return problem('receipt', 'warn', `FrostSweep cannot save to ${m[1]}.`,
      'Choose another place to save the receipt.', 'try-again', detail);
  }
  if (/^Failed to export: /.test(message)) {
    return problem('receipt', 'warn', 'The receipt could not be saved.',
      NO_SPACE.test(message) ? noSpaceText(message) : 'Try again, or choose another place to save it.', 'try-again', detail);
  }
  return null;
}

// When nothing more is known: what did not work, and that it can be tried again.
function otherProblem(ctx: ErrorContext, detail: string, status = 0): Problem {
  // The file service turns a run down before its first file moves. The plan may be used up.
  if (ctx.doing === 'move' && status >= 400 && status < 500) {
    return problem('other', 'danger', 'FrostSweep could not move the files.',
      'Nothing has moved. Review a new plan to try again.', 'review-again', detail);
  }
  const name = ctx.folder ? baseName(ctx.folder) : 'the folder';
  const [title, text]: [string, string] = {
    connect: ['FrostSweep could not load its rules.', 'Your files are safe. Try again.'],
    look: [`FrostSweep could not look through ${name}.`, 'Your files are safe. Try again.'],
    plan: ['FrostSweep could not make the plan.', 'Nothing has moved. Try again.'],
    move: ['FrostSweep could not finish moving the files.', 'Files that moved can be put back with Undo.'],
    undo: ['FrostSweep could not put the files back.', 'Your files are where they were before Undo. Try again.'],
    copies: [`FrostSweep could not look for copies in ${name}.`, 'Your files are safe. Try again.'],
    'save-rules': ['FrostSweep could not save the rules.', 'Your changes are still on screen. Try again.'],
    receipt: ['FrostSweep could not save the receipt.', 'Try again, or choose another place to save it.'],
  }[ctx.doing] as [string, string];
  return problem('other', 'danger', title, text, ctx.doing === 'move' ? null : 'try-again', detail);
}

/** The notice for an error from the file service, or from anything else that went wrong. */
export function describeError(err: unknown, ctx: ErrorContext): Problem {
  if (!(err instanceof ApiError)) {
    const detail = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
    // fetch rejects with a TypeError when nothing answers.
    if (err instanceof TypeError && /fetch/i.test(err.message)) return serviceProblem(detail);
    return otherProblem(ctx, detail);
  }
  const { status, code, message } = err;
  const detail = `${status || 'No answer'}: ${message}`;

  if (status === 0 || status === 401) return serviceProblem(detail);
  if (code === 'protected_folder' || (status === 403 && PROTECTED.test(message))) {
    return protectedProblem(message, ctx, detail);
  }
  if (code === 'folder_missing' || (status === 400 && /^Invalid folder path/.test(message))
    || (status === 404 && message !== 'Not Found')) {
    return missingProblem(ctx.folder, detail);
  }
  if (code === 'busy' || (status === 409 && /^FrostSweep is already moving files/.test(message))) {
    return problem('busy', 'warn', 'FrostSweep is already moving files.', 'Try again when it has finished.', null, detail);
  }
  if (code === 'plan_out_of_date' || (status === 409 && /^This plan is out of date/.test(message))) {
    return problem('out-of-date', 'warn', 'This plan is out of date.',
      'Some files changed after it was made. Nothing has moved.', 'review-again', detail);
  }
  if (status === 409 && /^The categories changed while the plan was being made/.test(message)) {
    return problem('out-of-date', 'warn', 'This plan is out of date.',
      'The rules changed while it was being made. Nothing has moved.', 'review-again', detail);
  }
  if (code === 'newer_run' || (status === 409 && /^Another run is now the latest one/.test(message))) {
    return problem('newer-run', 'warn', 'Another run is now the latest one.',
      'Check it in History, then press Undo again.', 'open-history', detail);
  }
  if (code === 'journal_write_failed' || (status === 500 && /^Nothing was moved, because the undo record could not be saved/.test(message))) {
    const text = NO_SPACE.test(message) ? noSpaceText(message)
      : NO_PERMISSION.test(message) ? 'FrostSweep cannot write to its settings folder. Check its permissions, then try again.'
        : 'Try again. If it happens again, copy the details from About and report a problem.';
    return problem('journal', 'danger', 'Nothing was moved, because the undo record could not be saved.', text, 'try-again', detail);
  }
  if (status === 400) {
    const found = destinationProblem(message, ctx, detail) ?? ruleNameProblem(message, detail);
    if (found) return found;
    if (/^Choose a folder/.test(message)) {
      return problem('missing', 'warn', 'No folder is chosen.', 'Choose a folder, then try again.', 'choose-folder', detail);
    }
    // A name such as 'photos.' or 'photos ', which Windows reads as 'photos'. The engine does not
    // say which part of the path it is, so the notice names the whole folder.
    if (/^Windows reads this folder's name as another name/.test(message)) {
      return problem('folder-name', 'danger', `Windows reads the name of ${ctx.folder || 'this folder'} as another name.`,
        'Rename the folder, then try again, or choose another folder.', 'choose-folder', detail);
    }
  }
  if (ctx.doing === 'receipt' || status === 403) {
    const found = receiptProblem(status, message, detail);
    if (found) return found;
  }
  // A 403 that is not a refused folder comes from the check of the connection itself (FS-T5).
  if (status === 403) return serviceProblem(detail);
  return otherProblem(ctx, detail, status);
}

/** Why one file did not move or go back (section 6.2). */
export type Cause = 'open' | 'permission' | 'changed' | 'gone' | 'full' | 'taken' | 'other';

/** The cause in a message from a move or a put back, such as "in use by another program". */
export function causeOf(message: string): Cause {
  if (/in use by another program|being used by another process|winerror 3[23]\b/i.test(message)) return 'open';
  if (NO_SPACE.test(message)) return 'full';
  if (/^No longer there|no longer exists|no such file|cannot find the file/i.test(message)) return 'gone';
  if (/^Changed after the plan was made/.test(message)) return 'changed';
  if (/^Its new name was taken after the plan was made/.test(message)) return 'taken';
  if (NO_PERMISSION.test(message)) return 'permission';
  return 'other';
}

export interface NotDone {
  name: string;          // the file's name
  path: string;          // where it is, as far as is known: the name alone if nothing more is
  cause: Cause;
  drive: string | null;  // where it did not fit, for 'full'
  detail: string;        // the engine's own words, for the console
}

/** The files a run did not move: those the plan no longer fit, then those whose move failed. */
export function notMoved(
  result: Pick<OrganizeResult, 'skipped' | 'errors'>, plan: Pick<Plan, 'items' | 'skipped'>,
): NotDone[] {
  // The plan's own rows come first in the result. The rest were found during the run.
  const late = result.skipped.slice(plan.skipped.length).map(s => ({
    name: baseName(s.source), path: s.source, cause: causeOf(s.reason), drive: null, detail: s.reason,
  }));
  // A failed move names only the file, so its plan row gives the path and where it was going.
  const failed = result.errors.map(e => {
    const item = plan.items.find(i => baseName(i.source) === e.file);
    return {
      name: e.file, path: item?.source ?? e.file, cause: causeOf(e.error),
      drive: driveOf(item?.target ?? ''), detail: e.error,
    };
  });
  return [...late, ...failed];
}

/** The files Undo could not put back, from its "{name} no longer exists" and "{name}: {why}" lines. */
export function undoNotDone(errors: string[]): NotDone[] {
  return errors.map(line => {
    const gone = /^(.+) no longer exists$/.exec(line);
    if (gone) return { name: gone[1], path: gone[1], cause: 'gone' as Cause, drive: null, detail: line };
    const split = line.indexOf(': ');
    const name = split > 0 ? line.slice(0, split) : line;
    return { name, path: name, cause: causeOf(split > 0 ? line.slice(split + 2) : line), drive: null, detail: line };
  });
}

/** One line of the log for a file that did not move, or with `undo`, did not go back. */
export function describeNotDone(d: NotDone, undo = false): string {
  switch (d.cause) {
    case 'open': return `${d.path} is open in another program.`;
    case 'permission': return `${d.path} needs a permission FrostSweep does not have.`;
    case 'changed': return `${d.path} changed after the plan was made.`;
    case 'gone': return `${d.path} is no longer there.`;
    case 'full': return `${d.path} did not fit on ${d.drive ?? 'its drive'}.`;
    case 'taken': return `Another file took the new name of ${d.path} after the plan was made.`;
    default: return undo ? `${d.path} could not be put back.` : `${d.path} could not move.`;
  }
}

// Each cause for one named file: what happened, then what to do. {folder} is the tidied folder.
const ONE_FILE: Record<Cause, (name: string, folder: string, drive: string) => string> = {
  open: (n, f) => `${n} is open in another program. Close it, then tidy ${f} again.`,
  permission: (n, f) => `${n} needs a permission FrostSweep does not have. Check its permissions, then tidy ${f} again.`,
  changed: (n, f) => `${n} changed after the plan was made. Tidy ${f} again to move it.`,
  gone: n => `${n} is no longer there, so there was nothing to move.`,
  full: (n, f, d) => `${n} did not fit on ${d}. Free some space, then tidy ${f} again.`,
  taken: (n, f) => `Another file took the new name of ${n} after the plan was made. Tidy ${f} again to move it.`,
  other: (n, f) => `${n} could not move. Tidy ${f} again to try once more.`,
};

// Each cause with its count, for the sentence that lists them all: [one, many].
const MANY_FILES: Record<Cause, [string, string]> = {
  open: ['is open in another program', 'are open in another program'],
  permission: ['needs a permission FrostSweep does not have', 'need a permission FrostSweep does not have'],
  changed: ['changed after the plan was made', 'changed after the plan was made'],
  gone: ['is no longer there', 'are no longer there'],
  full: ['did not fit on {drive}', 'did not fit on {drive}'],
  taken: ['had its new name taken after the plan was made', 'had their new names taken after the plan was made'],
  other: ['ran into another problem', 'ran into other problems'],
};
const CAUSE_ORDER: Cause[] = ['open', 'permission', 'changed', 'gone', 'full', 'taken', 'other'];

function driveWords(list: NotDone[]): string {
  const drives = [...new Set(list.map(d => d.drive))];
  return drives.length === 1 && drives[0] ? drives[0] : 'its drive';
}

/**
 * "2 are open in another program, 1 needs a permission FrostSweep does not have, and 1 changed after
 * the plan was made": largest first, and in the order of section 6.2 when two are as large.
 */
export function causesSentence(list: NotDone[], locale?: string): string {
  const counts = CAUSE_ORDER.map(cause => ({ cause, items: list.filter(d => d.cause === cause) }))
    .filter(c => c.items.length > 0)
    .sort((a, b) => b.items.length - a.items.length);  // stable, so ties keep CAUSE_ORDER
  return joinAnd(counts.map(({ cause, items }) => {
    const words = MANY_FILES[cause][items.length === 1 ? 0 : 1].replace('{drive}', driveWords(items));
    return `${formatCount(items.length, locale)} ${words}`;
  }), true);
}

/** The notice after a run when some files did not move (6.1 and 5.10), or null when all moved. */
export function notMovedProblem(list: NotDone[], folder: string, locale?: string): Problem | null {
  if (list.length === 0) return null;
  if (list.length === 1) {
    const [one] = list;
    return problem('not-moved', 'warn', '1 file stayed where it was.',
      ONE_FILE[one.cause](one.name, baseName(folder), one.drive ?? 'its drive'), 'show-in-folder');
  }
  return problem('not-moved', 'warn', `${countFiles(list.length, locale)} could not move.`,
    `${causesSentence(list, locale)}. They are still where they were.`, 'show-which');
}

/**
 * The notice after Undo when some files could not go back (6.1), from the list of undoNotDone.
 * `remaining` is how many files of the run can still go back, as the file service counts them.
 * A file that is no longer where FrostSweep moved it cannot go back, so for it the notice offers
 * nothing to try again. The engine does not say where the others are, so without a folder the
 * sentence says where FrostSweep moved them. `button` names the button that puts files back:
 * "Put back" in the design, "Undo" until the receipt and History have it.
 */
export function notPutBackProblem(
  list: NotDone[],
  { remaining, folder, button = 'Put back', locale }: { remaining: number; folder?: string; button?: string; locale?: string },
): Problem | null {
  if (list.length === 0) return null;
  const title = `${countFiles(list.length, locale)} could not be put back.`;
  // The file service counts a file that can go back only while it is where FrostSweep moved it.
  // With none left, those that failed for another reason have gone meanwhile too.
  const stuck = remaining > 0 ? list.filter(d => d.cause !== 'gone') : [];
  if (stuck.length === 0) {
    return problem('not-put-back', 'warn', title, list.length === 1
      ? `${list[0].name} is no longer where FrostSweep moved it, so it cannot be put back.`
      : 'They are no longer where FrostSweep moved them, so they cannot be put back.', null);
  }
  const again = `then press ${button} again.`;
  const permissions = stuck.every(d => d.cause === 'permission');
  let text: string;
  if (stuck.length < list.length) {
    // Some are gone and some can go back: the sentence says which can.
    const which = stuck.length === 1 ? 'the one that can still go back'
      : `the ${formatCount(stuck.length, locale)} that can still go back`;
    text = `${causesSentence(list, locale)}. ${permissions ? `Check the permissions of ${which}` : `Close any program using ${which}`}, ${again}`;
  } else if (stuck.length === 1) {
    const [one] = stuck;
    text = one.cause === 'open' ? `${one.name} is open in another program. Close it, ${again}`
      : one.cause === 'permission' ? `${one.name} needs a permission FrostSweep does not have. Check its permissions, ${again}`
        : `${one.name} is still ${folder ? `in ${folder}` : 'where FrostSweep moved it'}. Close any program using it, ${again}`;
  } else {
    const where = folder ? `in ${folder}` : 'where FrostSweep moved them';
    text = `${causesSentence(stuck, locale)}. They are still ${where}. ${permissions ? 'Check their permissions' : 'Close any program using them'}, ${again}`;
  }
  return problem('not-put-back', 'warn', title, text, 'try-again');
}

/** The notice when the file service is another version than the app (E7). */
export function versionProblem(version: string): Problem {
  return problem('version', 'warn', `The file service is a different version (${version}).`,
    'Reinstall FrostSweep to fix this.', null);
}

/** The words of the page that replaces the window when it fails (section 5.17). */
export const WINDOW_PROBLEM = {
  title: 'Something went wrong in this window',
  text: 'Your files are safe. Nothing moves without your approval. Reload the window to continue.',
  action: 'Reload window',
} as const;
