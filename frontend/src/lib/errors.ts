// What the page says when something does not work: the wording of the notices.
// One bold sentence says what happened, one plain sentence what to do, and there is at
// most one action. The engine's own text is technical: it goes to the console, never to the page.
//
// Runtime imports name the .ts file, so the unit tests can load this module in Node.
import { ApiError } from '../api/client.ts';
import type { OrganizeResult, Plan, UndoResult } from '../types';
import { countFiles, formatCount, formatWhen, joinAnd, visible } from './format.ts';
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
  | 'service' | 'refused' | 'protected' | 'missing' | 'folder-name' | 'busy' | 'stopped' | 'out-of-date' | 'journal' | 'run-missing'
  | 'destination' | 'rule-name' | 'receipt' | 'not-moved' | 'not-put-back' | 'version' | 'settings' | 'other';

export interface Problem {
  kind: ProblemKind;
  tone: 'warn' | 'danger';
  title: string;  // the bold sentence: what happened
  text: string;   // the plain sentence: what to do
  action: { id: ProblemAction; label: string } | null;
  detail: string; // the technical text, for the console and "Copy details"
}

/** What the person was doing when it went wrong. */
export type Doing =
  | 'connect' | 'look' | 'plan' | 'move' | 'undo' | 'check-undo' | 'history' | 'clear-history' | 'copies' | 'save-rules' | 'delete-rule' | 'receipt';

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
  return visible(trimmed.slice(Math.max(trimmed.lastIndexOf('/'), trimmed.lastIndexOf('\\')) + 1) || path);
}

/** "D:" for a Windows path, else null: other systems have no drive letters to name. */
export function driveOf(path: string): string | null {
  return /^([a-zA-Z]:)[\\/]/.exec(path)?.[1].toUpperCase() ?? null;
}

const NO_SPACE = /no space left|not enough space|disk is full|errno 28\b|winerror 112\b/i;
const NO_PERMISSION = /permission denied|access is denied|access denied|errno 13\b|winerror 5\b/i;

/** Why a write failed, as the engine says it with journal_write_failed and export_failed. */
type WriteCause = 'no_space' | 'no_permission' | 'other';

// The cause the engine sent. An older one sends none, so its message decides.
function writeCauseOf(err: ApiError): WriteCause {
  const sent = err.writeCause;
  if (sent === 'no_space' || sent === 'no_permission' || sent === 'other') return sent;
  return NO_SPACE.test(err.message) ? 'no_space' : NO_PERMISSION.test(err.message) ? 'no_permission' : 'other';
}

// The drive of the first quoted path in the engine's message, as Python names the file it could not write.
function quotedDrive(message: string): string | null {
  return driveOf(/'([a-zA-Z]:[\\/][^']*)'/.exec(message)?.[1] ?? '');
}

// The settings folder holds the undo record, so a path in the message names its drive.
function noSpaceText(message: string): string {
  return `There may be no free space on ${quotedDrive(message) ?? 'the drive that holds the settings folder'}. Free some space, then try again.`;
}

// For a reply without a code, the status and the start of the engine's message decide.
const PROTECTED = /is a system, program or app data folder|^The root of the disk cannot be organized|' holds (Windows|your home folder)\./;
// One sentence of the engine for each rule whose folder cannot be used. Several are joined by spaces.
const DESTINATION = /(?:The|Windows reads the) destination of '(.+?)' (must not be in a system|cannot be checked|goes through a link|as another name|must be a full path|must be text|is not set to a full path)/g;

/** The notice when the file service does not answer. Without it no view works. */
export function serviceProblem(detail = ''): Problem {
  return problem('service', 'danger', "FrostSweep's file service is not running.",
    'Your files are safe. Restart the file service to continue.', 'restart-service', detail);
}

// The file service runs, and does not take this page for its own: the secret or the address is not
// the one it knows. The page asks for a new secret by itself first, so then only a new start helps.
function refusedProblem(text: string, detail: string): Problem {
  return problem('refused', 'danger', 'The file service does not accept this window.', `Your files are safe. ${text}`, null, detail);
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

// Something other than a folder has the name, such as a file.
function notAFolderProblem(path: string | undefined, detail: string): Problem {
  return problem('missing', 'danger', `${path || 'The chosen path'} is not a folder.`, 'Choose another folder.',
    'choose-folder', detail);
}

function noFolderProblem(detail: string): Problem {
  return problem('missing', 'warn', 'No folder is chosen.', 'Choose a folder, then try again.', 'choose-folder', detail);
}

// A name such as 'photos.' or 'photos ', which Windows reads as 'photos'. The engine does not say
// which part of the path it is, so the notice names the whole folder.
function folderNameProblem(ctx: ErrorContext, detail: string): Problem {
  return problem('folder-name', 'danger', `Windows reads the name of ${ctx.folder || 'this folder'} as another name.`,
    'Rename the folder, then try again, or choose another folder.', 'choose-folder', detail);
}

// What the engine is doing, by the sentence it sends for each job. Moving is not the only one.
const RUNNING = ['is already moving files', 'is putting files back', 'is looking for copies', 'is looking through a folder'];

function busyProblem(message: string, detail: string): Problem {
  const doing = RUNNING.find(words => message.startsWith(`FrostSweep ${words}.`)) ?? 'is busy with something else';
  return problem('busy', 'warn', `FrostSweep ${doing}.`, 'Try again when it has finished.', null, detail);
}

// Only looking ends this way, so no file has moved.
function stoppedProblem(detail: string): Problem {
  return problem('stopped', 'warn', 'FrostSweep stopped before it had finished.', 'Nothing has moved. Try again.', 'try-again', detail);
}

function outOfDateProblem(detail: string): Problem {
  return problem('out-of-date', 'warn', 'This plan is out of date.',
    'Some files changed after it was made. Nothing has moved.', 'review-again', detail);
}

function rulesChangedProblem(detail: string): Problem {
  return problem('out-of-date', 'warn', 'This plan is out of date.',
    'The rules changed while it was being made. Nothing has moved.', 'review-again', detail);
}

// Another window cleared the history.
function runMissingProblem(detail: string): Problem {
  return problem('run-missing', 'warn', 'This run is no longer in History.',
    'Its files stay where they are now.', 'open-history', detail);
}

// What did not happen, as every request that needs the undo record can fail on it. 'check-undo' is
// the page asking which files can be put back.
const NO_RECORD: Partial<Record<Doing, string>> = {
  undo: 'Nothing was put back, because the undo record could not be opened.',
  receipt: 'The receipt was not saved, because the undo record could not be opened.',
  'check-undo': 'FrostSweep could not check which files can be put back.',
  history: 'FrostSweep could not read the history.',
  'clear-history': 'The history was not cleared, because the undo record could not be opened.',
};

function journalProblem(cause: WriteCause, message: string, doing: Doing, detail: string): Problem {
  const text = {
    no_space: noSpaceText(message),
    no_permission: 'FrostSweep cannot write to its settings folder. Check its permissions, then try again.',
    other: 'Try again. If it happens again, copy the details from About and report a problem.',
  }[cause];
  const title = NO_RECORD[doing] ?? 'Nothing was moved, because the undo record could not be saved.';
  return problem('journal', 'danger', title, text, 'try-again', detail);
}

// The rules stay as they were. Another program can hold their file, or the service could not read it
// before: then it saves nothing until the page has asked for the rules again, which Try again does.
function settingsProblem(cause: WriteCause, message: string, doing: Doing, detail: string): Problem {
  const text = {
    no_space: noSpaceText(message),
    // Windows says the same of a file that another program has open and only lets others read
    no_permission: 'FrostSweep cannot write to its settings file. Another program may have it open, or its folder does not allow changes. '
      + "Close that program or check the folder's permissions, then try again.",
    other: 'FrostSweep could not use its settings file. Another program may have it open. Close that program, then try again.',
  }[cause];
  const [title, kept] = doing === 'delete-rule' ? ['The rule was not deleted.', 'It is still in your rules.']
    : ['The rules were not saved.', 'Your changes are still on screen.'];
  return problem('settings', 'danger', title, `${kept} ${text}`, 'try-again', detail);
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

// The same problems under the field of the one rule they are about.
const FOLDER_PROBLEMS: Record<string, string> = {
  system: DESTINATION_TITLES.system,
  check: 'FrostSweep cannot check this folder. Choose another one.',
  link: 'This folder goes through a link. Choose another one.',
  name: 'Windows reads this folder as another name. Choose another one.',
  path: 'Type a full path, or choose a folder.',
};

/**
 * What the file service would not save, by the rule it names: a folder or a name. Null when it says
 * something else, which is then a notice at the top of the page.
 */
export function ruleFieldProblems(err: unknown): { rule: string; field: 'folder' | 'name'; text: string }[] | null {
  if (!(err instanceof ApiError) || err.status !== 400) return null;
  if (err.code !== null && err.code !== 'bad_destination' && err.code !== 'bad_category_name') return null;
  const folders = [...err.message.matchAll(DESTINATION)]
    .map(m => ({ rule: m[1], field: 'folder' as const, text: FOLDER_PROBLEMS[DESTINATION_KINDS[m[2]]] }));
  if (folders.length > 0 && err.code !== 'bad_category_name') return folders;
  if (err.code === 'bad_destination') return null;
  const name = /^'(.+?)' cannot be used as a category name\.|^There are two categories named '(.+?)'\./.exec(err.message);
  if (!name) return null;
  const rule = name[1] ?? name[2];
  const text = name[1] ? `"${rule}" cannot be used as a rule name.` : `There is already a rule called "${rule}".`;
  return [{ rule, field: 'name', text }];
}

function ruleNameProblem(message: string, detail: string): Problem | null {
  let m = /^'(.+?)' cannot be used as a category name\.( A name cannot hold)?/.exec(message);
  if (m) {
    return problem('rule-name', 'warn', `"${m[1]}" cannot be used as a rule name.`,
      m[2] ? 'A name cannot hold /, \\ or :, or be only dots. Rename the rule, then save again.'
        : 'Rename the rule, then save again.', null, detail);
  }
  if (/^(A category needs a name|Please enter a category name)\./.test(message)) {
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

// The receipt of the latest run. The place to save it is chosen in a dialog, so most
// problems are fixed by choosing another place.
function noRunProblem(detail: string): Problem {
  return problem('receipt', 'warn', 'There is no run to save yet.', 'Tidy a folder first. Then its receipt can be saved.', null, detail);
}

function saveFolderGoneProblem(message: string, detail: string): Problem {
  const folder = /^Parent directory does not exist: (.+)$/.exec(message)?.[1];
  return problem('receipt', 'warn', `${folder ?? 'The folder you chose'} is no longer there.`,
    'Choose another place to save the receipt.', 'try-again', detail);
}

function saveTypeProblem(detail: string): Problem {
  return problem('receipt', 'warn', 'A receipt can only be saved as .csv, .txt or .log.',
    'Choose a name that ends in .csv.', 'try-again', detail);
}

// A 403 is a write the system refused. Windows refuses one to a file another program has open too,
// and then the cause is 'other'.
function saveFailedProblem(status: number, cause: WriteCause, message: string, detail: string): Problem {
  if (status === 403) {
    const path = /^Permission denied writing to: (.+)$/.exec(message)?.[1];
    return problem('receipt', 'warn', path ? `FrostSweep cannot save to ${path}.` : 'FrostSweep cannot save the receipt there.',
      cause === 'other' ? 'It may be open in another program. Close it, then try again.'
        : 'Choose another place to save the receipt.', 'try-again', detail);
  }
  const text = {
    no_space: `There may be no free space on ${quotedDrive(message) ?? 'the drive you chose'}. Free some space, or choose another place to save it.`,
    no_permission: 'FrostSweep cannot write there. Choose another place to save it.',
    other: 'Try again, or choose another place to save it.',
  }[cause];
  return problem('receipt', 'warn', 'The receipt could not be saved.', text, 'try-again', detail);
}

// For a reply without a code: the receipt's problems, by the start of the engine's message.
function receiptProblem(err: ApiError, detail: string): Problem | null {
  const { status, message } = err;
  if (/^No log data to export/.test(message)) return noRunProblem(detail);
  if (/^Parent directory does not exist: /.test(message)) return saveFolderGoneProblem(message, detail);
  if (/^Export only supports/.test(message)) return saveTypeProblem(detail);
  if ((status === 403 && /^Permission denied writing to: /.test(message)) || /^Failed to export: /.test(message)) {
    return saveFailedProblem(status, writeCauseOf(err), message, detail);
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
    'check-undo': ['FrostSweep could not check which files can be put back.', 'Your files are safe. Try again.'],
    history: ['FrostSweep could not read the history.', 'Your files are safe. Try again.'],
    'clear-history': ['FrostSweep could not clear the history.', 'Your files are where they were. Try again.'],
    copies: [`FrostSweep could not look for copies in ${name}.`, 'Your files are safe. Try again.'],
    'save-rules': ['FrostSweep could not save the rules.', 'Your changes are still on screen. Try again.'],
    'delete-rule': ['FrostSweep could not delete the rule.', 'It is still in your rules, and no file was touched.'],
    receipt: ['FrostSweep could not save the receipt.', 'Try again, or choose another place to save it.'],
  }[ctx.doing] as [string, string];
  return problem('other', 'danger', title, text, ctx.doing === 'move' || ctx.doing === 'delete-rule' ? null : 'try-again', detail);
}

/** The error codes of the engine. */
export type ErrorCode =
  | 'no_folder' | 'folder_missing' | 'not_a_folder' | 'reserved_name' | 'bad_destination' | 'bad_category_name'
  | 'unknown_category' | 'wrong_token' | 'wrong_host' | 'wrong_origin' | 'catch_all_category' | 'plan_with_dry_run' | 'nothing_to_export' | 'export_folder_missing' | 'export_file_type'
  | 'protected_folder' | 'busy' | 'stopped' | 'plan_out_of_date' | 'categories_changed' | 'run_missing' | 'unknown_items' | 'journal_write_failed'
  | 'settings_not_saved' | 'export_failed' | 'invalid_request' | 'not_found' | 'method_not_allowed' | 'internal_error' | 'http_error';

type Handler = (err: ApiError, ctx: ErrorContext, detail: string) => Problem;

// A request the engine turned down or could not finish, with nothing more to say about it.
const unexplained: Handler = (err, ctx, detail) => otherProblem(ctx, detail, err.status);

// What each code means on the page. The code decides, because the message beside it may be
// reworded: the message only gives the names it holds, such as a rule's or a folder's.
const BY_CODE: Record<ErrorCode, Handler> = {
  no_folder: (_err, _ctx, detail) => noFolderProblem(detail),
  folder_missing: (_err, ctx, detail) => missingProblem(ctx.folder, detail),
  not_a_folder: (_err, ctx, detail) => notAFolderProblem(ctx.folder, detail),
  reserved_name: (_err, ctx, detail) => folderNameProblem(ctx, detail),
  bad_destination: (err, ctx, detail) => destinationProblem(err.message, ctx, detail)
    ?? problem('destination', 'danger', 'The folder of a rule cannot be used.',
      `${ctx.doing === 'move' ? 'Nothing has moved. ' : ''}Choose another folder for it in Rules, then try again.`, null, detail),
  bad_category_name: (err, _ctx, detail) => ruleNameProblem(err.message, detail)
    ?? problem('rule-name', 'warn', 'A rule name cannot be used.', 'Rename the rule, then save again.', null, detail),
  // Another window deleted a rule that this one still leaves out.
  unknown_category: (_err, _ctx, detail) => problem('other', 'warn', 'A rule that is not ticked no longer exists.',
    'Choose Reset options under the folder, then look through it again.', null, detail),
  wrong_token: (_err, _ctx, detail) => refusedProblem('Close FrostSweep and open it again.', detail),
  wrong_host: (_err, _ctx, detail) => refusedProblem('Open FrostSweep in its own window.', detail),
  wrong_origin: (_err, _ctx, detail) => refusedProblem('Open FrostSweep in its own window.', detail),
  catch_all_category: (_err, _ctx, detail) => problem('rule-name', 'warn',
    `The ${categoryLabel('other_files')} rule cannot be deleted.`, 'FrostSweep keeps it for files that fit no other rule.', null, detail),
  plan_with_dry_run: unexplained,
  nothing_to_export: (_err, _ctx, detail) => noRunProblem(detail),
  export_folder_missing: (err, _ctx, detail) => saveFolderGoneProblem(err.message, detail),
  export_file_type: (_err, _ctx, detail) => saveTypeProblem(detail),
  protected_folder: (err, ctx, detail) => protectedProblem(err.message, ctx, detail),
  busy: (err, _ctx, detail) => busyProblem(err.message, detail),
  stopped: (_err, _ctx, detail) => stoppedProblem(detail),
  plan_out_of_date: (_err, _ctx, detail) => outOfDateProblem(detail),
  categories_changed: (_err, _ctx, detail) => rulesChangedProblem(detail),
  run_missing: (_err, _ctx, detail) => runMissingProblem(detail),
  unknown_items: unexplained,
  journal_write_failed: (err, ctx, detail) => journalProblem(writeCauseOf(err), err.message, ctx.doing, detail),
  settings_not_saved: (err, ctx, detail) => settingsProblem(writeCauseOf(err), err.message, ctx.doing, detail),
  export_failed: (err, _ctx, detail) => saveFailedProblem(err.status, writeCauseOf(err), err.message, detail),
  invalid_request: unexplained,
  not_found: unexplained,
  method_not_allowed: unexplained,
  internal_error: unexplained,
  // Any other status. A 401 or 403 comes from the check of the connection itself.
  http_error: (err, ctx, detail) => (err.status === 401 || err.status === 403 ? serviceProblem(detail) : otherProblem(ctx, detail, err.status)),
};

function isErrorCode(code: string | null): code is ErrorCode {
  return code !== null && Object.hasOwn(BY_CODE, code);
}

/**
 * Whether a plan was refused because the rules were saved while it was being made. The Tidy page
 * then asks again with the new rules, so nobody needs to be told.
 */
export function rulesChanged(err: unknown): boolean {
  if (!(err instanceof ApiError) || err.status !== 409) return false;
  if (isErrorCode(err.code)) return err.code === 'categories_changed';
  return /^The categories changed while the plan was being made/.test(err.message);
}

/**
 * Whether the file service stopped making a plan, as it does for whatever is asked next, such as
 * Undo, or started again meanwhile, and lost it. The Tidy page then asks again once that is done, so
 * nobody needs to be told.
 */
export function planStopped(err: unknown): boolean {
  return err instanceof ApiError && ((err.status === 409 && err.code === 'stopped') || (err.status === 0 && err.code === 'restarted'));
}

const NO_RECORD_SENTENCE = /^(Nothing was (moved|put back)|No log was exported), because the undo record could not be|^The undo record could not be opened/;

// For a reply without a code, from an older engine, or with one this page does not know yet: the
// status and the start of the message decide, as they did before the codes.
function byMessage(err: ApiError, ctx: ErrorContext, detail: string): Problem {
  const { status, message } = err;
  if (status === 403 && PROTECTED.test(message)) return protectedProblem(message, ctx, detail);
  if ((status === 400 && /^Invalid folder path/.test(message)) || (status === 404 && message !== 'Not Found')) {
    return missingProblem(ctx.folder, detail);
  }
  if (status === 409 && /^FrostSweep is already moving files/.test(message)) return busyProblem(message, detail);
  if (status === 409 && /^This plan is out of date/.test(message)) return outOfDateProblem(detail);
  if (rulesChanged(err)) return rulesChangedProblem(detail);
  if (status === 500 && NO_RECORD_SENTENCE.test(message)) {
    return journalProblem(writeCauseOf(err), message, ctx.doing, detail);
  }
  if (status === 400) {
    const found = destinationProblem(message, ctx, detail) ?? ruleNameProblem(message, detail);
    if (found) return found;
    if (/^Choose a folder/.test(message)) return noFolderProblem(detail);
    if (/^Windows reads this folder's name as another name/.test(message)) return folderNameProblem(ctx, detail);
  }
  if (ctx.doing === 'receipt' || status === 403) {
    const found = receiptProblem(err, detail);
    if (found) return found;
  }
  // A 403 that is not a refused folder comes from the check of the connection itself.
  if (status === 403) return serviceProblem(detail);
  return otherProblem(ctx, detail, status);
}

/**
 * The notice for an error from the file service, or from anything else that went wrong. The
 * engine's code decides, and its cause where it gives one. A reply without a known code is
 * read by its status and message.
 */
export function describeError(err: unknown, ctx: ErrorContext): Problem {
  if (!(err instanceof ApiError)) {
    const detail = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
    // fetch rejects with a TypeError when nothing answers.
    if (err instanceof TypeError && /fetch/i.test(err.message)) return serviceProblem(detail);
    return otherProblem(ctx, detail);
  }
  const detail = `${err.status || 'No answer'}: ${err.message}`;
  if (err.status === 0) return serviceProblem(detail);
  if (isErrorCode(err.code)) return BY_CODE[err.code](err, ctx, detail);
  // A connection the file service did not accept, whatever the reply says
  if (err.status === 401) return serviceProblem(detail);
  return byMessage(err, ctx, detail);
}

/** Why one file did not move or go back. */
export type Cause = 'open' | 'permission' | 'changed' | 'gone' | 'full' | 'taken' | 'together' | 'way' | 'moved-again' | 'other-drive' | 'other';

/**
 * The cause in a message from a move or a put back, such as "in use by another program". The code
 * decides for a file that stayed, or went back, because one kept together with it could not move:
 * its message names that file, whose name could hold any words.
 */
export function causeOf(message: string, code?: string): Cause {
  if (code === 'family' || code === 'put_back' || /^(Kept with a file it belongs with|Moved, then put back)/.test(message)) return 'together';
  if (code === 'link_on_the_way' || code === 'folder_replaced') return 'way';
  if (code === 'moved_again') return 'moved-again';
  if (code === 'other_drive') return 'other-drive';
  if (code === 'changed' || code === 'gone') return code;
  if (code === 'name_taken') return 'taken';
  if (/in use by another program|being used by another process|winerror 3[23]\b/i.test(message)) return 'open';
  if (NO_SPACE.test(message)) return 'full';
  if (/^No longer there|no longer exists|no such file|cannot find the file/i.test(message)) return 'gone';
  if (/^Changed after the plan was made/.test(message)) return 'changed';
  if (/^Its new name was taken after the plan was made/.test(message)) return 'taken';
  if (NO_PERMISSION.test(message)) return 'permission';
  return 'other';
}

export interface NotDone {
  name: string;          // the file's name, as the page shows it
  path: string;          // where it is, as far as is known: the name alone if nothing more is
  cause: Cause;
  drive: string | null;  // where it did not fit, for 'full'
  detail: string;        // the engine's own words, for the console
  laterRun?: string;     // when the run started that moved it again, for 'moved-again'
}

// A file that did move, but could not go back after one kept together with it had failed.
const APART = /^It moved, but could not be put back/;

/** The names of the files that moved, though the files they are kept together with did not. */
export function movedApart(result: Pick<OrganizeResult, 'errors'>): string[] {
  return result.errors.filter(e => APART.test(e.error)).map(e => visible(e.file));
}

/**
 * The files a run did not move: those the plan no longer fit, then those whose move failed. The ones
 * it did not come to, because it was stopped, have no problem, so they are not here.
 */
export function notMoved(
  result: Pick<OrganizeResult, 'skipped' | 'errors'> & Partial<Pick<OrganizeResult, 'moves'>>, plan: Pick<Plan, 'items' | 'skipped'>,
): NotDone[] {
  // The plan's own rows come first in the result. The rest were found during the run.
  const added = result.skipped.slice(plan.skipped.length);
  const late = added.filter(s => s.code !== 'stopped').map(s => ({
    name: baseName(s.source),
    // One that went back under another name, because its own was taken meanwhile, is there now.
    path: s.code === 'put_back' && s.match ? s.match : s.source,
    cause: causeOf(s.reason, s.code), drive: null, detail: s.reason,
  }));
  // A failed move names only the file, so its plan row gives the path and where it was going. Two
  // folders can hold a file of that name: only the one nothing else is known about can be it.
  const known = new Set([...(result.moves ?? []).map(([source]) => source), ...added.map(s => s.source)]);
  const failed = result.errors.filter(e => !APART.test(e.error)).map(e => {
    const named = plan.items.filter(i => baseName(i.source) === visible(e.file) && !known.has(i.source));
    const item = named.length === 1 ? named[0] : undefined;
    return {
      name: visible(e.file), path: item?.source ?? e.file, cause: causeOf(e.error),
      drive: driveOf(item?.target ?? ''), detail: e.error,
    };
  });
  return [...late, ...failed];
}

/**
 * The files Undo could not put back. The file service lists each with a code. From an older one, only
 * its lines "{name} no longer exists" and "{name}: {why}" tell.
 */
export function undoNotDone(errors: string[], listed?: UndoResult['not_put_back']): NotDone[] {
  if (listed) {
    return listed.map(f => ({
      name: baseName(f.path), path: f.path, drive: null, detail: f.error, laterRun: f.later_run?.started,
      // 'failed' has its reason in the sentence only
      cause: causeOf(f.error.slice(f.error.indexOf(': ') + 2), f.code),
    }));
  }
  return errors.map(line => {
    const gone = /^(.+) no longer exists$/.exec(line);
    if (gone) return { name: gone[1], path: gone[1], cause: 'gone' as Cause, drive: null, detail: line };
    const split = line.indexOf(': ');
    const name = split > 0 ? line.slice(0, split) : line;
    return { name, path: name, cause: causeOf(split > 0 ? line.slice(split + 2) : line), drive: null, detail: line };
  });
}

const laterRun = (d: NotDone, locale?: string) =>
  (d.laterRun ? ` by the run of ${formatWhen(d.laterRun, undefined, { locale })}` : ' by a later run');

/** One line for a file that did not move, or with `undo`, did not go back. */
export function describeNotDone(d: NotDone, undo = false): string {
  const path = visible(d.path);
  switch (d.cause) {
    case 'open': return `${path} is open in another program.`;
    case 'permission': return `${path} needs a permission FrostSweep does not have.`;
    case 'changed': return `${path} changed after the plan was made.`;
    case 'gone': return `${path} is no longer there.`;
    case 'full': return `${path} did not fit on ${d.drive ?? 'its drive'}.`;
    case 'taken': return `Another file took the new name of ${path} after the plan was made.`;
    case 'together': return `${path} stayed, because a file kept together with it could not move.`;
    case 'way': return `${path} stayed, because a folder on its way was replaced or is now a link.`;
    case 'moved-again': return `${path} was moved again${laterRun(d)}, or changed before that. Undo that run first.`;
    case 'other-drive': return `${path} is on another drive than the one connected now. Connect the drive it was moved to first.`;
    default: return undo ? `${path} could not be put back.` : `${path} could not move.`;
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
  together: (n, f) => `${n} stayed, because a file kept together with it could not move. Tidy ${f} again to try once more.`,
  way: (n, f) => `${n} stayed, because a folder on its way was replaced or is now a link. Tidy ${f} again to try once more.`,
  'moved-again': n => `${n} was moved again by a later run.`,
  'other-drive': n => `${n} is on another drive than the one connected now.`,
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
  together: ['stayed with a file it is kept together with', 'stayed with files they are kept together with'],
  way: ['had a folder on its way replaced', 'had a folder on their way replaced'],
  'moved-again': ['was moved again by a later run', 'were moved again by later runs'],
  'other-drive': ['is on another drive than the one connected now', 'are on another drive than the one connected now'],
  other: ['ran into another problem', 'ran into other problems'],
};
const CAUSE_ORDER: Cause[] = ['open', 'permission', 'changed', 'gone', 'full', 'taken', 'together', 'way', 'moved-again', 'other-drive', 'other'];

function driveWords(list: NotDone[]): string {
  const drives = [...new Set(list.map(d => d.drive))];
  return drives.length === 1 && drives[0] ? drives[0] : 'its drive';
}

/**
 * "2 are open in another program, 1 needs a permission FrostSweep does not have, and 1 changed after
 * the plan was made": largest first, and in the order of CAUSE_ORDER when two are as large.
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

/** The notice after a run when some files did not move, or null when all moved. */
export function notMovedProblem(list: NotDone[], folder: string, locale?: string): Problem | null {
  if (list.length === 0) return null;
  if (list.length === 1) {
    const [one] = list;
    return problem('not-moved', 'warn', one.cause === 'gone' ? '1 file could not move.' : '1 file stayed where it was.',
      ONE_FILE[one.cause](one.name, baseName(folder), one.drive ?? 'its drive'), 'show-in-folder');
  }
  const gone = list.filter(d => d.cause === 'gone').length;
  const still = gone === 0 ? ' They are still where they were.' : gone < list.length ? ' The others are still where they were.' : '';
  return problem('not-moved', 'warn', `${countFiles(list.length, locale)} could not move.`,
    `${causesSentence(list, locale)}.${still}`, 'show-which');
}

/**
 * The notice after Undo when some files could not go back, from the list of undoNotDone.
 * `remaining` is how many files of the run can still go back, as the file service counts them.
 * A file that is no longer where FrostSweep moved it cannot go back, so for it the notice offers
 * nothing to try again. The engine does not say where the others are, so without a folder the
 * sentence says where FrostSweep moved them. `button` names the button that puts files back.
 */
export function notPutBackProblem(
  list: NotDone[],
  { remaining, folder, button = 'Put back', locale }: { remaining: number; folder?: string; button?: string; locale?: string },
): Problem | null {
  if (list.length === 0) return null;
  const title = `${countFiles(list.length, locale)} could not be put back.`;
  // The file service counts a file that can go back only while it is where FrostSweep moved it.
  // With none left, those that failed for another reason have gone meanwhile too.
  // Not those that something else holds back: they are not counted, and are still there.
  const held = (d: NotDone) => d.cause === 'moved-again' || d.cause === 'way' || d.cause === 'together' || d.cause === 'other-drive';
  const stuck = list.filter(d => held(d) || (remaining > 0 && d.cause !== 'gone'));
  if (stuck.length === 0) {
    return problem('not-put-back', 'warn', title, list.length === 1
      ? `${list[0].name} is no longer where FrostSweep moved it, so it cannot be put back.`
      : 'They are no longer where FrostSweep moved them, so they cannot be put back.', null);
  }
  const again = `then press ${button} again.`;
  const permissions = stuck.every(d => d.cause === 'permission');
  let text: string;
  if (stuck.some(held)) {
    // Closing a program does not help these. "Show which" says it for each file.
    const [one] = stuck;
    text = list.length > 1 ? `${causesSentence(list, locale)}.`
      : one.cause === 'moved-again' ? `${one.name} was moved again${laterRun(one, locale)}, or changed before that. Undo that run first, ${again}`
        : one.cause === 'other-drive' ? `${one.name} is on another drive than the one connected now. Connect the drive it was moved to, ${again}`
        : one.cause === 'way' ? `A folder on the way to ${one.name} was replaced or is now a link, so it stays where it is.`
          : `${one.name} stays with a file it is kept together with, which cannot go back.`;
    if (list.length > 1 && stuck.every(d => d.cause === 'moved-again')) text += ` Undo the later runs first, ${again}`;
    if (list.length > 1 && stuck.every(d => d.cause === 'other-drive')) text += ` Connect the drive they were moved to, ${again}`;
  } else if (stuck.length < list.length) {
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

/** The notice when the file service is another version than the app. */
export function versionProblem(version: string): Problem {
  return problem('version', 'warn', `The file service is a different version (${version}).`,
    'Reinstall FrostSweep to fix this.', null);
}

/**
 * The notice while the file service is down, after "Restart file service" was pressed: 'busy' while it
 * starts, and why it did not when it did not.
 */
export function restartProblem(state: RestartState | null): Problem {
  const down = serviceProblem();
  if (state === 'busy') return { ...down, text: 'Your files are safe. The file service is starting again.' };
  if (state === 'failed') {
    return { ...down, title: 'The file service did not start.', text: 'Your files are safe. Try again. If it happens again, close FrostSweep and open it again.' };
  }
  if (state === 'moving') {
    return {
      ...down, title: 'The file service does not answer, and it may still be moving files.',
      text: 'No file is lost. Wait a moment, then try again. If it goes on, close FrostSweep and open it again.',
    };
  }
  return down;
}
export type RestartState = 'busy' | 'failed' | 'moving';

/**
 * What Copy details takes from a page that failed. The folder of the program goes out of it: it can
 * hold the name of the person, and problem reports are public.
 */
export function windowErrorDetails(error: Error | null, stack: string, agent: string): string {
  return ['FrostSweep window error', `${error?.name}: ${error?.message}`, error?.stack ?? '', stack, agent]
    .filter(Boolean).join('\n').replace(/\b(?:file|https?):\/\/\S*\//g, '');
}

/** The words of the page that replaces the window when it fails. */
export const WINDOW_PROBLEM = {
  title: 'Something went wrong in this window',
  text: 'Your files are safe. Nothing moves without your approval. Reload the window to continue.',
  action: 'Reload window',
} as const;
