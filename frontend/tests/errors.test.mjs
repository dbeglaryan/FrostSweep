// Run with: npm test
// What the page says for each reply of the file service, and the
// reasons why a file stayed. The engine's error code decides, and its cause where it
// gives one. A reply without a code, from an older engine, is read by its status and the start of
// its message, so most tests here use the engine's own words without a code, and the tests at the
// end give each row with its code as well.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ApiError, runPlan } from '../src/api/client.ts';
import {
  causeOf, causesSentence, describeError, describeNotDone, movedApart, notMoved, notMovedProblem, notPutBackProblem,
  restartProblem, serviceProblem, undoNotDone, versionProblem, windowErrorDetails, WINDOW_PROBLEM,
} from '../src/lib/errors.ts';
import { formatWhen } from '../src/lib/format.ts';

const PLAN = { doing: 'plan', folder: 'C:\\Users\\me\\Downloads' };
const reply = (status, message, ctx = PLAN) => describeError(new ApiError(status, message), ctx);
// The same reply with the engine's code, and the cause of a failed write.
const coded = (status, code, message, ctx = PLAN, cause = null) =>
  describeError(new ApiError(status, message, code, cause), ctx);
// What the notice shows: the bold sentence, the plain one and the button.
const shown = p => [p.title, p.text, p.action?.label ?? null];

test('no answer: the file service is not running', () => {
  const words = [
    "FrostSweep's file service is not running.",
    'Your files are safe. Restart the file service to continue.',
    'Restart file service',
  ];
  assert.deepEqual(shown(reply(0, 'No answer from http://127.0.0.1:19542/api/config: Failed to fetch')), words);
  // The desktop app has no port when the service never started
  assert.deepEqual(shown(reply(0, 'The desktop app has no port for the file service: it is not running.')), words);
  // fetch itself rejects with a TypeError
  assert.deepEqual(shown(describeError(new TypeError('Failed to fetch'), { doing: 'connect' })), words);
  assert.equal(reply(0, 'x').tone, 'danger');
});

test('the token check: 401 and a 403 that is not about a folder show the service row', () => {
  assert.equal(reply(401, 'Not authenticated').kind, 'service');
  assert.equal(reply(403, 'Not allowed').kind, 'service');
});

test('a protected folder', () => {
  const p = reply(403, "'C:\\Windows' is a system, program or app data folder, so FrostSweep will not touch it.",
    { doing: 'look', folder: 'C:\\Windows' });
  assert.deepEqual(shown(p), [
    'FrostSweep does not tidy system folders.',
    'C:\\Windows holds files your computer needs. Choose another folder.',
    'Choose another folder…',
  ]);
  assert.equal(p.tone, 'danger');
  // The other refusals of the engine name the folder in the same way, or not at all
  assert.equal(reply(403, "'C:\\Users\\me' holds your home folder. Choose a folder inside it.").text,
    'C:\\Users\\me holds files your computer needs. Choose another folder.');
  assert.equal(reply(403, "'C:\\' holds Windows. Choose a folder inside it.").kind, 'protected');
  assert.equal(reply(403, 'The root of the disk cannot be organized. Choose a folder inside it.', { doing: 'look', folder: 'D:\\' }).text,
    'D:\\ holds files your computer needs. Choose another folder.');
});

test('a folder that is no longer there', () => {
  const words = [
    'E:\\Photos is no longer there.',
    'It may have been moved or renamed, or its drive is not connected. Choose another folder.',
    'Choose another folder…',
  ];
  assert.deepEqual(shown(reply(400, 'Invalid folder path', { doing: 'look', folder: 'E:\\Photos' })), words);
  assert.deepEqual(shown(reply(404, 'Folder not found', { doing: 'look', folder: 'E:\\Photos' })), words);
});

test('busy', () => {
  const p = reply(409, 'FrostSweep is already moving files. Try again when it has finished.', { doing: 'move' });
  assert.deepEqual(shown(p), ['FrostSweep is already moving files.', 'Try again when it has finished.', null]);
  assert.equal(p.tone, 'warn');
  // Moving is not the only thing it does. The title must not say so when no file moves.
  for (const doing of ['is putting files back', 'is looking for copies', 'is looking through a folder']) {
    assert.equal(coded(409, 'busy', `FrostSweep ${doing}. Try again when it has finished.`).title, `FrostSweep ${doing}.`);
  }
  assert.equal(coded(409, 'busy', 'Something new.').title, 'FrostSweep is busy with something else.');
});

test('a plan that is out of date', () => {
  assert.deepEqual(shown(reply(409, 'This plan is out of date. Review a new plan.', { doing: 'move' })), [
    'This plan is out of date.', 'Some files changed after it was made. Nothing has moved.', 'Review a new plan',
  ]);
  // The rules changed while the plan was being made
  assert.deepEqual(shown(reply(409, 'The categories changed while the plan was being made. Review a new plan.')), [
    'This plan is out of date.', 'The rules changed while it was being made. Nothing has moved.', 'Review a new plan',
  ]);
});

test('the undo record could not be saved, by cause', () => {
  const prefix = 'Nothing was moved, because the undo record could not be saved: ';
  const record = "'C:\\Users\\me\\AppData\\Roaming\\FrostSweep\\runs\\run-1.json'";
  const full = reply(500, `${prefix}[Errno 28] No space left on device: ${record}`, { doing: 'move' });
  assert.deepEqual(shown(full), [
    'Nothing was moved, because the undo record could not be saved.',
    'There may be no free space on C:. Free some space, then try again.',
    'Try again',
  ]);
  assert.equal(reply(500, `${prefix}[WinError 112] There is not enough space on the disk`).text,
    'There may be no free space on the drive that holds the settings folder. Free some space, then try again.');
  assert.equal(reply(500, `${prefix}[Errno 13] Permission denied: ${record}`).text,
    'FrostSweep cannot write to its settings folder. Check its permissions, then try again.');
  assert.equal(reply(500, `${prefix}[Errno 5] Input/output error`).text,
    'Try again. If it happens again, copy the details from About and report a problem.');
});

test('the undo record could not be opened: what did not happen depends on what was asked', () => {
  const cannot = 'FrostSweep cannot write to its settings folder. Check its permissions, then try again.';
  const file = `[Errno 13] Permission denied: 'C:\\Users\\me\\AppData\\Roaming\\FrostSweep\\runs\\lock'`;
  // The page asks what can be put back when it opens and after each run
  for (const [doing, words, title] of [
    ['check-undo', 'The undo record could not be opened', 'FrostSweep could not check which files can be put back.'],
    ['undo', 'Nothing was put back, because the undo record could not be opened',
      'Nothing was put back, because the undo record could not be opened.'],
    ['receipt', 'No log was exported, because the undo record could not be opened',
      'The receipt was not saved, because the undo record could not be opened.'],
    ['move', 'Nothing was moved, because the undo record could not be saved',
      'Nothing was moved, because the undo record could not be saved.'],
  ]) {
    assert.deepEqual(shown(coded(500, 'journal_write_failed', `${words}: ${file}`, { doing }, 'no_permission')), [title, cannot, 'Try again'], doing);
    // The same without a code: an older file service sends the sentence alone
    assert.deepEqual(shown(reply(500, `${words}: ${file}`, { doing })), [title, cannot, 'Try again'], doing);
  }
  assert.equal(coded(500, 'journal_write_failed', 'Reworded', { doing: 'check-undo' }, 'no_space').text,
    'There may be no free space on the drive that holds the settings folder. Free some space, then try again.');
});

test('a file kept together with one that could not move says so', () => {
  const plan = {
    items: ['film.mkv', 'film.srt', 'film.en.srt'].map(n => ({
      source: `C:\\in\\${n}`, target: `D:\\Video\\${n}`, category: 'video', size: 1, renamed: false,
    })),
    skipped: [],
  };
  const back = 'Moved, then put back, because a file kept together with it could not move (film.srt)';
  const missed = notMoved({
    skipped: [
      // Its own name was taken meanwhile, so it is back under another one
      { source: 'C:\\in\\film.mkv', reason: back, match: 'C:\\in\\film (restored).mkv', code: 'put_back' },
      { source: 'C:\\in\\film.en.srt', reason: 'Kept with a file it belongs with (No longer there.mkv)', match: null, code: 'family' },
    ],
    errors: [{ file: 'film.srt', error: 'in use by another program. It was left where it is.' }],
  }, plan);
  assert.deepEqual(missed.map(d => describeNotDone(d)), [
    'C:\\in\\film (restored).mkv stayed, because a file kept together with it could not move.',
    'C:\\in\\film.en.srt stayed, because a file kept together with it could not move.',
    'C:\\in\\film.srt is open in another program.',
  ]);
  assert.equal(notMovedProblem(missed, 'C:\\in', 'en-US').text,
    '2 stayed with files they are kept together with and 1 is open in another program. They are still where they were.');
  // Without a code the sentence decides
  assert.equal(causeOf(back), 'together');
  assert.equal(causeOf('Kept with a file it belongs with (No longer there.mkv)'), 'together');
});

test('a run that is no longer in the history', () => {
  assert.deepEqual(shown(coded(404, 'run_missing', 'This run is not in the history.', { doing: 'undo' })), [
    'This run is no longer in History.', 'Its files stay where they are now.', 'Open History']);
});

test('files that could not move: the reasons, largest first', () => {
  const file = (name, cause) => ({ name, path: name, cause, drive: null, detail: '' });
  const list = [
    file('a.pdf', 'changed'), file('b.pdf', 'open'), file('c.pdf', 'permission'), file('d.pdf', 'open'),
  ];
  assert.deepEqual(shown(notMovedProblem(list, 'C:\\Users\\me\\Downloads', 'en-US')), [
    '4 files could not move.',
    '2 are open in another program, 1 needs a permission FrostSweep does not have, and 1 changed after the plan was made. They are still where they were.',
    'Show which',
  ]);
  assert.equal(causesSentence([file('a', 'gone'), file('b', 'gone'), file('c', 'permission'), file('d', 'permission')], 'en-US'),
    '2 need a permission FrostSweep does not have and 2 are no longer there');
  assert.equal(causesSentence([{ ...file('a', 'full'), drive: 'D:' }, { ...file('b', 'full'), drive: 'D:' }], 'en-US'),
    '2 did not fit on D:');
  assert.equal(notMovedProblem([], 'C:\\in'), null);
});

test('one file that could not move is named', () => {
  const p = notMovedProblem([{ name: 'report.pdf', path: 'C:\\in\\report.pdf', cause: 'open', drive: null, detail: '' }],
    'C:\\Users\\me\\Downloads');
  assert.deepEqual(shown(p), [
    '1 file stayed where it was.',
    'report.pdf is open in another program. Close it, then tidy Downloads again.',
    'Show in folder',
  ]);
});

test('a run result gives each file its cause', () => {
  const plan = {
    items: [
      { source: 'C:\\in\\a.pdf', target: 'D:\\Docs\\a.pdf', category: 'documents', size: 1, renamed: false },
      { source: 'C:\\in\\b.mp4', target: 'D:\\Videos\\b.mp4', category: 'videos', size: 1, renamed: false },
      { source: 'C:\\in\\c.txt', target: 'D:\\Docs\\c.txt', category: 'documents', size: 1, renamed: false },
    ],
    skipped: [{ source: 'C:\\in\\.hidden', reason: 'Hidden', match: null }],
  };
  const result = {
    // The plan's own rows come first, then the ones found while moving
    skipped: [...plan.skipped, { source: 'C:\\in\\c.txt', reason: 'Changed after the plan was made', match: null }],
    errors: [
      { file: 'a.pdf', error: 'in use by another program. It was left where it is.' },
      { file: 'b.mp4', error: 'No space left on device' },
    ],
  };
  const missed = notMoved(result, plan);
  assert.deepEqual(missed.map(d => [d.path, d.cause, d.drive]), [
    ['C:\\in\\c.txt', 'changed', null], ['C:\\in\\a.pdf', 'open', 'D:'], ['C:\\in\\b.mp4', 'full', 'D:'],
  ]);
  assert.deepEqual(missed.map(d => describeNotDone(d)), [
    'C:\\in\\c.txt changed after the plan was made.',
    'C:\\in\\a.pdf is open in another program.',
    'C:\\in\\b.mp4 did not fit on D:.',
  ]);
  // As large as each other, so in the order of CAUSE_ORDER
  assert.equal(notMovedProblem(missed, 'C:\\in', 'en-US').text,
    '1 is open in another program, 1 changed after the plan was made, and 1 did not fit on D:. They are still where they were.');
});

test('the causes are read from the engine\'s words', () => {
  assert.equal(causeOf('in use by another program. It was left where it is.'), 'open');
  assert.equal(causeOf('access denied. It was left where it is.'), 'permission');
  assert.equal(causeOf('There is not enough space on the disk'), 'full');
  assert.equal(causeOf('No longer there'), 'gone');
  assert.equal(causeOf('Its new name was taken after the plan was made'), 'taken');
  assert.equal(causeOf('Invalid argument'), 'other');
});

// The engine's lines after Undo: "{name} no longer exists" and "{name}: {why}".
const GONE = name => `${name} no longer exists`;
const OPEN = name => `${name}: in use by another program. It was left where it is.`;
const DENIED = name => `${name}: access denied. It was left where it is.`;

test('files that could not be put back because a program has them open', () => {
  const three = undoNotDone([OPEN('a.pdf'), OPEN('b.pdf'), OPEN('c.pdf')]);
  assert.deepEqual(shown(notPutBackProblem(three, { remaining: 3, folder: 'C:\\Users\\me\\Pictures', locale: 'en-US' })), [
    '3 files could not be put back.',
    '3 are open in another program. They are still in C:\\Users\\me\\Pictures. Close any program using them, then press Put back again.',
    'Try again',
  ]);
  // The engine does not say where they are yet, and this page calls the button Undo
  assert.deepEqual(shown(notPutBackProblem(undoNotDone([OPEN('a.pdf')]), { remaining: 1, button: 'Undo' })), [
    '1 file could not be put back.', 'a.pdf is open in another program. Close it, then press Undo again.', 'Try again',
  ]);
  assert.equal(notPutBackProblem(undoNotDone([DENIED('a.pdf'), DENIED('b.pdf')]), { remaining: 2, button: 'Undo', locale: 'en-US' }).text,
    '2 need a permission FrostSweep does not have. They are still where FrostSweep moved them. Check their permissions, then press Undo again.');
  assert.equal(notPutBackProblem(undoNotDone(['a.pdf: Invalid argument']), { remaining: 1, button: 'Undo' }).text,
    'a.pdf is still where FrostSweep moved it. Close any program using it, then press Undo again.');
  assert.equal(notPutBackProblem([], { remaining: 0 }), null);
  assert.deepEqual(undoNotDone([GONE('a.pdf'), OPEN('b.pdf')]).map(d => [d.name, d.cause]), [['a.pdf', 'gone'], ['b.pdf', 'open']]);
});

test('a file that is no longer where FrostSweep moved it cannot be tried again', () => {
  // Pressing Undo again would do nothing for it, or put back the files of an older run
  assert.deepEqual(shown(notPutBackProblem(undoNotDone([GONE('report.pdf')]), { remaining: 0, button: 'Undo' })), [
    '1 file could not be put back.', 'report.pdf is no longer where FrostSweep moved it, so it cannot be put back.', null,
  ]);
  assert.deepEqual(shown(notPutBackProblem(undoNotDone([GONE('a.pdf'), GONE('b.pdf')]), { remaining: 0, button: 'Undo' })), [
    '2 files could not be put back.', 'They are no longer where FrostSweep moved them, so they cannot be put back.', null,
  ]);
  // Gone files and files a program has open: only the second can go back
  const mixed = undoNotDone([GONE('a.pdf'), OPEN('b.pdf'), OPEN('c.pdf')]);
  assert.deepEqual(shown(notPutBackProblem(mixed, { remaining: 2, button: 'Undo', locale: 'en-US' })), [
    '3 files could not be put back.',
    '2 are open in another program and 1 is no longer there. Close any program using the 2 that can still go back, then press Undo again.',
    'Try again',
  ]);
  assert.equal(notPutBackProblem(undoNotDone([GONE('a.pdf'), DENIED('b.pdf')]), { remaining: 1, button: 'Undo', locale: 'en-US' }).text,
    '1 needs a permission FrostSweep does not have and 1 is no longer there. Check the permissions of the one that can still go back, then press Undo again.');
  // The file service says none of the run can go back any more, whatever the reason was
  assert.equal(notPutBackProblem(undoNotDone([OPEN('a.pdf')]), { remaining: 0, button: 'Undo' }).action, null);
});

test('a different version of the file service', () => {
  assert.deepEqual(shown(versionProblem('2.1.0')), [
    'The file service is a different version (2.1.0).', 'Reinstall FrostSweep to fix this.', null,
  ]);
});

test('restarting the file service: while it starts, and why it did not', () => {
  assert.deepEqual(shown(restartProblem(null)), shown(serviceProblem()));
  assert.equal(restartProblem(null).action.label, 'Restart file service');
  assert.deepEqual(shown(restartProblem('failed')).slice(0, 2), [
    'The file service did not start.', 'Your files are safe. Try again. If it happens again, close FrostSweep and open it again.',
  ]);
  assert.match(restartProblem('moving').title, /may still be moving files/);
  assert.doesNotMatch(restartProblem('moving').text, /Your files are safe/, 'nobody knows yet');
});

test('the details of a window that failed do not say where the program is', () => {
  const error = new TypeError('x is not a function');
  error.stack = 'TypeError: x is not a function\n    at Rl (file:///C:/Users/sam/AppData/Local/Programs/FrostSweep/resources/app.asar/frontend/dist/assets/index-a1.js:9:1204)';
  const text = windowErrorDetails(error, '\n    at App (http://localhost:5173/src/App.tsx:3:1)', 'Agent/1');
  assert.doesNotMatch(text, /sam|Users|localhost/);
  for (const kept of ['x is not a function', 'index-a1.js:9:1204', 'App.tsx:3:1', 'Agent/1']) assert.ok(text.includes(kept), kept);
});

test('the window failed', () => {
  assert.deepEqual([WINDOW_PROBLEM.title, WINDOW_PROBLEM.text, WINDOW_PROBLEM.action], [
    'Something went wrong in this window',
    'Your files are safe. Nothing moves without your approval. Reload the window to continue.',
    'Reload window',
  ]);
});

test('the technical text never reaches the page, but is kept for the details', () => {
  const message = "Nothing was moved, because the undo record could not be saved: [Errno 28] No space left on device: 'C:\\x\\r.json'";
  const p = reply(500, message);
  assert.doesNotMatch(`${p.title} ${p.text}`, /Errno|r\.json|No space left/);
  assert.match(p.detail, /Errno 28/);
  // Anything not known yet says what did not work, and keeps the engine's words for the console
  const other = reply(500, 'Internal Server Error', { doing: 'look', folder: 'C:\\Users\\me\\Downloads' });
  assert.deepEqual(shown(other), ['FrostSweep could not look through Downloads.', 'Your files are safe. Try again.', 'Try again']);
  assert.match(other.detail, /Internal Server Error/);
});

test('problems with a rule say "rule"', () => {
  assert.deepEqual(shown(reply(400, "The destination of 'Images' must not be in a system, program or app data folder. 'C:\\Windows\\x' is in one.")), [
    'A rule cannot send files to a system folder.', 'Choose another folder for the Images rule, then try again.', null,
  ]);
  assert.equal(reply(400, "The destination of 'Images' must be a full path. 'pics' is not one. The destination of 'Music' must be a full path. 'm' is not one.").text,
    'Change the folder of the Images and Music rules to a full path, then try again.');
  assert.equal(reply(400, "'a/b' cannot be used as a category name. A name cannot hold /, \\ or :, or be only dots.").title,
    '"a/b" cannot be used as a rule name.');
  assert.equal(reply(400, "There are two categories named 'Images'.").title, 'There are two rules called "Images".');
});

// The engine's words for a folder of a rule that goes through a link, or that Windows reads as
// another name, from the checks of a plan, of a run and of saving the rules.
const LINK = label => `The destination of '${label}' goes through a link inside the folder being sorted: C:\\Users\\me\\Downloads\\${label}. FrostSweep does not move files through links it finds there.`;
const RESERVED = label => `Windows reads the destination of '${label}' as another name: C:\\Users\\me\\${label}.. Choose another folder.`;

test('a folder of a rule that goes through a link, or that Windows reads as another name', () => {
  for (const doing of ['plan', 'save-rules']) {
    const ctx = { doing, folder: 'C:\\Users\\me\\Downloads' };
    assert.deepEqual(shown(reply(400, LINK('Documents'), ctx)), [
      'The folder of a rule goes through a link.', 'Choose another folder for the Documents rule, then try again.', null,
    ]);
    assert.deepEqual(shown(reply(400, RESERVED('Setup Files'), ctx)), [
      'Windows reads the folder of a rule as another name.', 'Choose another folder for the Setup Files rule, then try again.', null,
    ]);
  }
  // Several problems come joined by a space, each naming its rule
  assert.equal(reply(400, `${LINK('Documents')} ${LINK('Images')}`).text,
    'Choose another folder for the Documents and Images rules, then try again.');
  const mixed = reply(400, `${LINK('Documents')} ${RESERVED('Music')} The destination of 'Fonts' must not be in a system, program or app data folder. 'C:\\Windows\\Fonts' is in one.`);
  assert.deepEqual(shown(mixed), [
    'The folders of 3 rules cannot be used.', 'Choose another folder for the Documents, Music and Fonts rules, then try again.', null,
  ]);
  assert.equal(mixed.tone, 'danger');
  // The technical text stays in the details
  assert.doesNotMatch(`${mixed.title} ${mixed.text}`, /C:\\|sorted|Windows reads the destination/);
  assert.match(mixed.detail, /goes through a link/);
});

test('a run that is turned down before its first file moves says that nothing moved', () => {
  const ctx = { doing: 'move', folder: 'C:\\Users\\me\\Downloads' };
  // The plan was approved, then the run found the link as it started
  assert.deepEqual(shown(reply(400, LINK('Documents'), ctx)), [
    'The folder of a rule goes through a link.',
    'Nothing has moved. Choose another folder for the Documents rule, then try again.',
    null,
  ]);
  assert.equal(reply(400, RESERVED('Music'), ctx).text, 'Nothing has moved. Choose another folder for the Music rule, then try again.');
  // Any other refusal of the run: the plan may be used up, so a new one is needed
  assert.deepEqual(shown(reply(422, 'Unprocessable Entity', ctx)), [
    'FrostSweep could not move the files.', 'Nothing has moved. Review a new plan to try again.', 'Review a new plan',
  ]);
  // Only a failure during the run may leave some files moved
  assert.deepEqual(shown(reply(500, 'Internal Server Error', ctx)), [
    'FrostSweep could not finish moving the files.', 'Files that moved can be put back with Undo.', null,
  ]);
});

test('a folder whose name Windows reads as another name', () => {
  const message = "Windows reads this folder's name as another name. Rename it first.";
  for (const doing of ['look', 'plan', 'copies']) {
    assert.deepEqual(shown(reply(400, message, { doing, folder: 'C:\\Users\\me\\photos.' })), [
      'Windows reads the name of C:\\Users\\me\\photos. as another name.',
      'Rename the folder, then try again, or choose another folder.',
      'Choose another folder…',
    ]);
  }
  assert.equal(reply(400, message, { doing: 'look' }).title, 'Windows reads the name of this folder as another name.');
});

test('saving a receipt', () => {
  const ctx = { doing: 'receipt' };
  assert.equal(reply(400, 'No log data to export', ctx).title, 'There is no run to save yet.');
  assert.equal(reply(403, 'Permission denied writing to: C:\\Windows\\r.csv', ctx).title, 'FrostSweep cannot save to C:\\Windows\\r.csv.');
  assert.equal(reply(400, 'Parent directory does not exist: E:\\gone', ctx).title, 'E:\\gone is no longer there.');
});

// --- By code ---

const RECORD = "'C:\\Users\\me\\AppData\\Roaming\\FrostSweep\\runs\\run-1.json'";
const JOURNAL = 'Nothing was moved, because the undo record could not be saved: ';
// Each reply of the engine that has a notice: its status, code, the engine's words, what the
// person was doing, the cause, and what the notice shows. The words are the engine's own, so the
// same reply without its code shows the same notice.
const ROWS = [
  ['a protected folder', 403, 'protected_folder',
    "'C:\\Windows' is a system, program or app data folder, so FrostSweep will not touch it.", { doing: 'look', folder: 'C:\\Windows' }, null,
    ['FrostSweep does not tidy system folders.', 'C:\\Windows holds files your computer needs. Choose another folder.', 'Choose another folder…']],
  ['a folder that is no longer there', 400, 'folder_missing', 'Invalid folder path', { doing: 'look', folder: 'E:\\Photos' }, null,
    ['E:\\Photos is no longer there.', 'It may have been moved or renamed, or its drive is not connected. Choose another folder.', 'Choose another folder…']],
  ['busy', 409, 'busy', 'FrostSweep is already moving files. Try again when it has finished.', { doing: 'move' }, null,
    ['FrostSweep is already moving files.', 'Try again when it has finished.', null]],
  ['a plan that is out of date', 409, 'plan_out_of_date', 'This plan is out of date. Review a new plan.', { doing: 'move' }, null,
    ['This plan is out of date.', 'Some files changed after it was made. Nothing has moved.', 'Review a new plan']],
  ['rules that changed while the plan was made', 409, 'categories_changed',
    'The categories changed while the plan was being made. Review a new plan.', PLAN, null,
    ['This plan is out of date.', 'The rules changed while it was being made. Nothing has moved.', 'Review a new plan']],
  ['no space for the undo record', 500, 'journal_write_failed', `${JOURNAL}[Errno 28] No space left on device: ${RECORD}`, { doing: 'move' }, 'no_space',
    ['Nothing was moved, because the undo record could not be saved.', 'There may be no free space on C:. Free some space, then try again.', 'Try again']],
  ['no permission for the undo record', 500, 'journal_write_failed', `${JOURNAL}[Errno 13] Permission denied: ${RECORD}`, { doing: 'move' }, 'no_permission',
    ['Nothing was moved, because the undo record could not be saved.',
      'FrostSweep cannot write to its settings folder. Check its permissions, then try again.', 'Try again']],
  ['another problem with the undo record', 500, 'journal_write_failed', `${JOURNAL}[Errno 5] Input/output error`, { doing: 'move' }, 'other',
    ['Nothing was moved, because the undo record could not be saved.',
      'Try again. If it happens again, copy the details from About and report a problem.', 'Try again']],
];

test('each reply by its code, and by its words alone', () => {
  for (const [name, status, code, message, ctx, cause, words] of ROWS) {
    assert.deepEqual(shown(coded(status, code, message, ctx, cause)), words, name);
    assert.deepEqual(shown(reply(status, message, ctx)), words, `${name}, without a code`);
  }
  // No answer has no code at all, and a refused connection shows the same, whatever its code
  assert.equal(coded(0, null, 'No answer from http://127.0.0.1:19542/api/config: Failed to fetch').kind, 'service');
  assert.equal(coded(401, 'http_error', 'Not authenticated').kind, 'service');
  assert.equal(coded(403, 'http_error', 'Not allowed').kind, 'service');
});

test('the code decides, whatever the words beside it say', () => {
  // The engine may reword a message. The code stays.
  assert.equal(coded(409, 'busy', 'Reworded: this plan is out of date.').kind, 'busy');
  assert.equal(coded(403, 'protected_folder', 'Reworded refusal', { doing: 'look', folder: 'C:\\Windows' }).text,
    'C:\\Windows holds files your computer needs. Choose another folder.');
  // The cause decides too: here the message says the disk is full, the cause that permission is missing
  assert.equal(coded(500, 'journal_write_failed', `${JOURNAL}[Errno 28] No space left on device`, PLAN, 'no_permission').text,
    'FrostSweep cannot write to its settings folder. Check its permissions, then try again.');
  // Something other than a folder has the name: it is there, so it is not "no longer there"
  assert.deepEqual(shown(coded(400, 'not_a_folder', 'Invalid folder path', { doing: 'look', folder: 'E:\\notes.txt' })),
    ['E:\\notes.txt is not a folder.', 'Choose another folder.', 'Choose another folder…']);
  // A code from a later engine is read by its words, as a reply without one
  assert.equal(coded(409, 'a_code_from_later', 'This plan is out of date. Review a new plan.').kind, 'out-of-date');
  assert.equal(coded(500, 'a_code_from_later', 'Internal Server Error', { doing: 'look', folder: 'C:\\in' }).title,
    'FrostSweep could not look through in.');
});

test('every code of the engine has its words, and none shows the engine\'s own text', () => {
  const CODES = [
    [400, 'no_folder', 'missing'], [400, 'folder_missing', 'missing'], [400, 'not_a_folder', 'missing'],
    [400, 'reserved_name', 'folder-name'], [400, 'bad_destination', 'destination'], [400, 'bad_category_name', 'rule-name'],
    [400, 'catch_all_category', 'rule-name'], [400, 'plan_with_dry_run', 'other'], [400, 'nothing_to_export', 'receipt'],
    [400, 'export_folder_missing', 'receipt'], [400, 'export_file_type', 'receipt'], [403, 'protected_folder', 'protected'],
    [409, 'busy', 'busy'], [409, 'stopped', 'stopped'], [409, 'plan_out_of_date', 'out-of-date'], [409, 'categories_changed', 'out-of-date'],
    [404, 'run_missing', 'run-missing'], [400, 'unknown_items', 'other'], [500, 'journal_write_failed', 'journal'], [403, 'export_failed', 'receipt'],
    [500, 'export_failed', 'receipt'], [422, 'invalid_request', 'other'], [404, 'not_found', 'other'],
    [405, 'method_not_allowed', 'other'], [500, 'internal_error', 'other'], [418, 'http_error', 'other'],
    [401, 'wrong_token', 'refused'], [403, 'wrong_host', 'refused'], [403, 'wrong_origin', 'refused'], [400, 'unknown_category', 'other'],
  ];
  for (const [status, code, kind] of CODES) {
    for (const doing of ['plan', 'move', 'receipt']) {
      const p = coded(status, code, 'TECHNICAL TEXT', { doing, folder: 'C:\\Users\\me\\Downloads' });
      assert.equal(p.kind, kind, `${code} while ${doing}`);
      assert.ok(p.title && p.text, code);
      assert.doesNotMatch(`${p.title} ${p.text} ${p.action?.label ?? ''}`, /TECHNICAL|_/, code);
      assert.match(p.detail, /TECHNICAL TEXT/);
    }
  }
});

test('a page the file service does not accept is told so, not that nothing runs', () => {
  assert.deepEqual(shown(coded(401, 'wrong_token', 'No')), ['The file service does not accept this window.', 'Your files are safe. Close FrostSweep and open it again.', null]);
  for (const code of ['wrong_host', 'wrong_origin']) {
    assert.equal(coded(403, code, 'No').text, 'Your files are safe. Open FrostSweep in its own window.');
  }
  assert.deepEqual(shown(coded(400, 'unknown_category', "There is no category named 'x'.")), [
    'A rule that is not ticked no longer exists.', 'Choose Reset options under the folder, then look through it again.', null]);
});

test('a file that did not go back says why by its code, and names the run that has it now', () => {
  const file = (code, over = {}) => ({ path: 'C:\\in\\Documents\\a.pdf', code, error: 'a.pdf: in use by another program. It was left where it is.', later_run: null, ...over });
  const list = (...listed) => undoNotDone(listed.map(f => f.error), listed);
  assert.deepEqual(['gone', 'moved_again', 'link_on_the_way', 'family', 'failed'].map(c => list(file(c))[0].cause),
    ['gone', 'moved-again', 'way', 'together', 'open']);
  const again = list(file('moved_again', { later_run: { run_id: 'r2', started: '2026-12-18T09:15:00' } }));
  const { text } = notPutBackProblem(again, { remaining: 0, locale: 'en-US' });
  assert.match(text, /^a\.pdf was moved again by the run of December 18, 2026, 9:15 AM, or changed before that\. Undo that run first, then press Put back again\.$/);
  assert.ok(describeNotDone(again[0], true).startsWith(`C:\\in\\Documents\\a.pdf was moved again by the run of ${formatWhen('2026-12-18T09:15:00')}, or`));
  // Closing a program helps none of these, and they are not gone
  const mixed = notPutBackProblem([...again, ...list(file('family'))], { remaining: 0, locale: 'en-US' }).text;
  assert.equal(mixed, '1 stayed with a file it is kept together with and 1 was moved again by a later run.');
  assert.doesNotMatch(notPutBackProblem(list(file('link_on_the_way')), { remaining: 0 }).text, /no longer|Close/);
  // Another stick has the letter of the one the files are on
  const drive = list(file('other_drive'));
  assert.match(notPutBackProblem(drive, { remaining: 0 }).text, /^a\.pdf is on another drive than the one connected now\. Connect the drive it was moved to, then press Put back again\.$/);
  assert.match(notPutBackProblem([...drive, ...drive], { remaining: 0 }).text, /^2 are on another drive .* Connect the drive they were moved to, then/);
  assert.match(describeNotDone(drive[0], true), /Connect the drive it was moved to first\.$/);
});

test('a file that failed is found in the plan also when its name holds a mark nobody sees', () => {
  const name = 'holiday\u202Egpj.exe';
  const plan = { items: [{ source: `C:\\in\\${name}`, target: `D:\\x\\${name}` }], skipped: [] };
  const [one] = notMoved({ skipped: [], errors: [{ file: name, error: 'in use by another program' }], moves: [] }, plan);
  assert.deepEqual([one.path, one.name], [`C:\\in\\${name}`, 'holiday\uFFFDgpj.exe'], 'the real path, to show it in its folder');
  assert.doesNotMatch(describeNotDone(one), /\u202E/);
});

test('the files a stopped run did not come to have no problem', () => {
  const source = n => `C:\\in\\${n}`;
  const plan = { items: ['a', 'b', 'sub\\b', 'c', 'd'].map(n => ({ source: source(n), target: `D:\\x\\${n}` })), skipped: [] };
  const result = {
    skipped: [
      { source: source('c'), reason: 'Not reached', match: null, code: 'stopped' },
      { source: source('d'), reason: 'A folder on its way is now a link', match: null, code: 'link_on_the_way' },
    ],
    errors: [{ file: 'b', error: 'in use by another program' }], moves: [[source('b'), 'D:\\x\\b']],
  };
  const missed = notMoved(result, plan);
  assert.deepEqual(missed.map(d => [d.path, d.cause]), [[source('d'), 'way'], [source('sub\\b'), 'open']], 'the b that moved is not the one that failed');
  assert.match(describeNotDone(missed[0]), /a folder on its way was replaced or is now a link/);
  // With nothing to tell them apart, no folder is guessed
  assert.equal(notMoved({ ...result, moves: [] }, plan).at(-1).path, 'b');
});

test('a file that moved without its set is not said to have stayed', () => {
  const error = 'It moved, but could not be put back with the files kept together with it: in use by another program';
  const result = { skipped: [], errors: [{ file: 'film.mkv', error }] };
  assert.deepEqual(notMoved(result, { items: [], skipped: [] }), []);
  assert.deepEqual(movedApart(result), ['film.mkv']);
});

test('a file that is gone is not said to be where it was', () => {
  const file = (name, cause) => ({ name, path: name, cause, drive: null, detail: '' });
  assert.equal(notMovedProblem([file('a', 'gone')], 'C:\\in').title, '1 file could not move.');
  assert.equal(notMovedProblem([file('a', 'gone'), file('b', 'gone')], 'C:\\in', 'en-US').text, '2 are no longer there.');
  assert.match(notMovedProblem([file('a', 'gone'), file('b', 'open')], 'C:\\in', 'en-US').text, /The others are still where they were\.$/);
});

test('the other codes by their words: folders, rules and receipts', () => {
  assert.deepEqual(shown(coded(400, 'no_folder', 'Choose a folder')), ['No folder is chosen.', 'Choose a folder, then try again.', 'Choose another folder…']);
  assert.equal(coded(400, 'reserved_name', "Windows reads this folder's name as another name. Rename it first.",
    { doing: 'look', folder: 'C:\\Users\\me\\photos.' }).title, 'Windows reads the name of C:\\Users\\me\\photos. as another name.');
  // A rule's folder: the names come from the words, and words this page cannot read still say "rule"
  assert.equal(coded(400, 'bad_destination', "The destination of 'Images' must be a full path. 'pics' is not one.").text,
    'Change the folder of the Images rule to a full path, then try again.');
  assert.deepEqual(shown(coded(400, 'bad_destination', 'Reworded', { doing: 'move' })),
    ['The folder of a rule cannot be used.', 'Nothing has moved. Choose another folder for it in Rules, then try again.', null]);
  assert.equal(coded(400, 'bad_category_name', "There are two categories named 'Images'.").title, 'There are two rules called "Images".');
  assert.equal(coded(400, 'bad_category_name', 'Please enter a category name.').title, 'A rule has no name.');
  assert.equal(coded(400, 'bad_category_name', 'Reworded').title, 'A rule name cannot be used.');
  assert.equal(coded(400, 'catch_all_category', "'other_files' is reserved as a catch-all.").title, 'The Other Files rule cannot be deleted.');
  // A refused run moved nothing, and the plan may be used up
  assert.equal(coded(400, 'plan_with_dry_run', 'x', { doing: 'move' }).action.label, 'Review a new plan');
  assert.equal(coded(422, 'invalid_request', '[]', { doing: 'move' }).title, 'FrostSweep could not move the files.');
  assert.equal(coded(500, 'internal_error', 'Something unexpected went wrong in FrostSweep.', { doing: 'move' }).title,
    'FrostSweep could not finish moving the files.');

  const saving = cause => shown(coded(500, 'settings_not_saved', "Nothing was changed, because the settings could not be saved: [Errno 28] x: 'E:\\s\\c.json'", { doing: 'save-rules' }, cause));
  assert.deepEqual(saving('no_space'), ['The rules were not saved.',
    'Your changes are still on screen. There may be no free space on E:. Free some space, then try again.', 'Try again']);
  // Windows gives this cause for a file another program has open too, so both reasons are named
  assert.equal(saving('no_permission')[1], 'Your changes are still on screen. FrostSweep cannot write to its settings file. '
    + "Another program may have it open, or its folder does not allow changes. Close that program or check the folder's permissions, then try again.");
  assert.match(saving('other')[1], /still on screen\. .*Another program may have it open\./);
  assert.deepEqual(shown(coded(500, 'settings_not_saved', 'x', { doing: 'delete-rule' }, 'other')).slice(0, 2),
    ['The rule was not deleted.', 'It is still in your rules. FrostSweep could not use its settings file. Another program may have it open. Close that program, then try again.']);

  const save = { doing: 'receipt' };
  assert.equal(coded(400, 'nothing_to_export', 'No log data to export', save).title, 'There is no run to save yet.');
  assert.equal(coded(400, 'export_folder_missing', 'Parent directory does not exist: E:\\gone', save).title, 'E:\\gone is no longer there.');
  // The types are those the engine takes
  const [, types] = /if ext not in \(([^)]*)\):/.exec(readFileSync(new URL('../../backend/main.py', import.meta.url), 'utf8'));
  const [first, ...rest] = types.match(/\.\w+/g);
  const wrongType = coded(400, 'export_file_type', 'Export only supports .csv, .txt, .log files', save);
  assert.equal(wrongType.title, `A receipt can only be saved as ${[first, ...rest.slice(0, -1)].join(', ')} or ${rest.at(-1)}.`);
  assert.equal(wrongType.text, 'Choose a name that ends in .csv.');
  assert.deepEqual(shown(coded(403, 'export_failed', 'Permission denied writing to: C:\\Windows\\r.csv', save, 'no_permission')),
    ['FrostSweep cannot save to C:\\Windows\\r.csv.', 'Choose another place to save the receipt.', 'Try again']);
  // Windows refuses a write to a file another program has open as well
  assert.equal(coded(403, 'export_failed', 'Permission denied writing to: E:\\r.csv', save, 'other').text,
    'It may be open in another program. Close it, then try again.');
  assert.deepEqual(shown(coded(500, 'export_failed', "Failed to export: [Errno 28] No space left on device: 'E:\\r.csv'", save, 'no_space')),
    ['The receipt could not be saved.', 'There may be no free space on E:. Free some space, or choose another place to save it.', 'Try again']);
  assert.equal(coded(500, 'export_failed', 'Failed to export: [Errno 30] Read-only file system', save, 'no_permission').text,
    'FrostSweep cannot write there. Choose another place to save it.');
  assert.equal(coded(500, 'export_failed', 'Failed to export: [Errno 5] Input/output error', save, 'other').text,
    'Try again, or choose another place to save it.');
});

test('the page reads the code and the cause of each error reply', async () => {
  const saved = { window: globalThis.window, fetch: globalThis.fetch };
  const answer = (status, body) => async () => ({ ok: false, status, json: async () => body });
  globalThis.window = {};
  try {
    globalThis.fetch = answer(500, { detail: `${JOURNAL}[Errno 28] No space left on device`, code: 'journal_write_failed', cause: 'no_space' });
    await assert.rejects(runPlan('p1'), e => e instanceof ApiError && e.status === 500
      && e.code === 'journal_write_failed' && e.writeCause === 'no_space' && e.message.startsWith(JOURNAL));
    // An older engine sends neither
    globalThis.fetch = answer(409, { detail: 'This plan is out of date. Review a new plan.' });
    await assert.rejects(runPlan('p1'), e => e.code === null && e.writeCause === null);
    // FastAPI's list of what is wrong with a request
    globalThis.fetch = answer(422, { detail: [{ loc: ['body', 'plan_id'] }], code: 'invalid_request' });
    await assert.rejects(runPlan('p1'), e => e.code === 'invalid_request' && /plan_id/.test(e.message));
  } finally {
    globalThis.window = saved.window;
    globalThis.fetch = saved.fetch;
  }
});
