// Run with: npm test
// What the page says for each reply of the file service: the rows of section 6.1 of the design,
// and the reasons of section 6.2. Until the engine sends error codes (E10), the status and the
// start of its message decide, so each test uses the engine's own words.
import test from 'node:test';
import assert from 'node:assert/strict';
import { ApiError } from '../src/api/client.ts';
import {
  causeOf, causesSentence, describeError, describeNotDone, notMoved, notMovedProblem, notPutBackProblem,
  undoNotDone, versionProblem, WINDOW_PROBLEM,
} from '../src/lib/errors.ts';

const reply = (status, message, ctx = { doing: 'plan', folder: 'C:\\Users\\me\\Downloads' }) =>
  describeError(new ApiError(status, message), ctx);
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
  // FS-T5 will reconnect once quietly first. Until then the row above is the fallback.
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

test('another run is now the latest one', () => {
  assert.deepEqual(shown(reply(409, 'Another run is now the latest one. Check it and press Undo again.', { doing: 'undo' })), [
    'Another run is now the latest one.', 'Check it in History, then press Undo again.', 'Open History',
  ]);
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
  // As large as each other, so in the order of the table in section 6.2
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
