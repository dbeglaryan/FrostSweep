// Run with: npm test
// The shell of the window: the views and their keys, F6, the window title, the bottom strip and the
// narrow layout.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { formatWhen } from '../src/lib/format.ts';
import {
  keyShortcut, menuActions, nextRegion, shortcutActions, shortcutOf, shortcutRows, statusFor, stripFor, thisComputer, viewLabel, VIEWS, windowTitle,
} from '../src/lib/shell.ts';

const FRONTEND = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (...parts) => readFileSync(join(FRONTEND, ...parts), 'utf8').replace(/\r\n/g, '\n');

// A key press as the browser reports it. Without a code, the code is the one of the key on a US layout.
const press = (key, mods = {}, code = undefined) => ({
  key, code: code ?? (/^[0-9]$/.test(key) ? `Digit${key}` : /^[a-z]$/i.test(key) ? `Key${key.toUpperCase()}` : key === ',' ? 'Comma' : key),
  ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...mods,
});
const ctrl = { ctrlKey: true };
const cmd = { metaKey: true };

test('the nav pane has the four views, then Settings, each with its key', () => {
  assert.deepEqual(VIEWS.map(v => [v.id, v.label, v.key]), [
    ['tidy', 'Tidy', '1'], ['history', 'History', '2'], ['duplicates', 'Duplicates', '3'], ['rules', 'Rules', '4'],
    ['settings', 'Settings', ','],
  ]);
  assert.equal(viewLabel('rules'), 'Rules');
});

test('Ctrl+1 to Ctrl+4 open the four views and Ctrl+, opens Settings', () => {
  assert.deepEqual(['1', '2', '3', '4', ','].map(k => shortcutOf(press(k, ctrl), false)),
    ['tidy', 'history', 'duplicates', 'rules', 'settings']);
  // A French keyboard needs Shift for digits, so the key says "&" while its place says Digit1.
  assert.equal(shortcutOf(press('&', ctrl, 'Digit1'), false), 'tidy');
  assert.equal(shortcutOf(press('2', ctrl, 'Numpad2'), false), 'history');
  // On a French keyboard the comma is where M is on a US one.
  assert.equal(shortcutOf(press(',', ctrl, 'KeyM'), false), 'settings');
  for (const k of ['5', '0', '9']) assert.equal(shortcutOf(press(k, ctrl), false), null, `Ctrl+${k}`);
});

test('on a Mac, Cmd takes the place of Ctrl', () => {
  assert.equal(shortcutOf(press('1', cmd), true), 'tidy');
  assert.equal(shortcutOf(press(',', cmd), true), 'settings');
  assert.equal(shortcutOf(press('o', cmd), true), 'choose-folder');
  assert.equal(shortcutOf(press('1', ctrl), true), null, 'Ctrl+1 on a Mac');
  assert.equal(shortcutOf(press('1', cmd), false), null, 'the Windows key and 1');
  assert.equal(shortcutOf(press('1', { ctrlKey: true, metaKey: true }), false), null);
  assert.equal(keyShortcut('1', false), 'Control+1');
  assert.equal(keyShortcut(',', true), 'Meta+,');
});

test('the other keys that have something to do', () => {
  assert.equal(shortcutOf(press('o', ctrl), false), 'choose-folder');
  assert.equal(shortcutOf(press('O', ctrl), false), 'choose-folder', 'with Caps Lock on');
  // A layout without Latin letters: the key in the place of O
  assert.equal(shortcutOf(press('щ', ctrl, 'KeyO'), false), 'choose-folder');
  assert.equal(shortcutOf(press('Enter', ctrl), false), 'review');
  assert.equal(shortcutOf(press('s', ctrl), false), 'save');
  assert.equal(shortcutOf(press('f', ctrl), false), 'find');
  assert.equal(shortcutOf(press('F5'), false), 'look-again');
  assert.equal(shortcutOf(press('F1'), false), 'shortcuts');
  assert.equal(shortcutOf(press('F6'), false), 'next-region');
  assert.equal(shortcutOf(press('F6', { shiftKey: true }), false), 'previous-region');
});

test('keys with another meaning are left alone', () => {
  const none = [
    press('1'), press('o'), press('Enter'), press('s'),           // typing
    press('1', { altKey: true }), press('1', { ctrlKey: true, altKey: true }),  // Alt is the menu, AltGr is Ctrl+Alt
    press('o', { ctrlKey: true, shiftKey: true }), press('1', { ctrlKey: true, shiftKey: true }),
    press('F5', ctrl), press('F5', { shiftKey: true }), press('F6', ctrl), press('F6', { altKey: true }),
    press('F1', ctrl), press('F1', { shiftKey: true }), press('F1', { altKey: true }),
    press('z', ctrl), press('Escape'), press('Tab'), press('Delete'),
  ];
  for (const p of none) assert.equal(shortcutOf(p, false), null, JSON.stringify(p));
});

test('no key can move or put back files on its own', () => {
  // Every key the shortcuts could ever answer, with every mix of modifiers
  const keys = [
    ...'abcdefghijklmnopqrstuvwxyz0123456789,.;/'.split(''),
    ...Array.from({ length: 12 }, (_, i) => `F${i + 1}`), 'Enter', 'Escape', 'Delete', 'Backspace', ' ', 'Tab',
  ];
  const seen = new Set();
  for (const key of keys) {
    for (let m = 0; m < 16; m++) {
      const mods = { ctrlKey: !!(m & 1), metaKey: !!(m & 2), altKey: !!(m & 4), shiftKey: !!(m & 8) };
      for (const mac of [false, true]) {
        const s = shortcutOf(press(key, mods), mac);
        if (s) seen.add(s);
      }
    }
  }
  assert.deepEqual([...seen].sort(), [
    'choose-folder', 'duplicates', 'find', 'history', 'look-again', 'next-region', 'previous-region', 'review', 'rules',
    'save', 'settings', 'shortcuts', 'tidy',
  ]);
});

// The page's actions, each recording that it ran. Move and Undo are among them, so the test can
// see that no key ever reaches them.
function recorder() {
  const ran = [];
  const record = name => (...args) => ran.push([name, ...args]);
  const actions = {
    chooseView: record('view'), chooseFolder: record('choose-folder'), lookAgain: record('look'), find: record('find'),
    review: record('review'), save: record('save'), focusRegion: record('region'),
    showShortcuts: record('shortcuts'),
    approve: record('MOVE'), undo: record('UNDO'), runPlan: record('MOVE'), undoOrganize: record('UNDO'),
  };
  return { ran, actions };
}

test('each key does what its button does, and only while the button can be pressed', () => {
  const run = (state, shortcut) => {
    const { ran, actions } = recorder();
    const handler = shortcutActions({ view: 'tidy', locked: false, ready: true, folder: 'C:\\in', canReview: true, ...state }, actions)[shortcut];
    if (!handler) return null;
    handler();
    return ran;
  };
  assert.deepEqual(run({}, 'review'), [['review']]);
  assert.deepEqual(run({}, 'look-again'), [['look']]);
  assert.deepEqual(run({}, 'choose-folder'), [['choose-folder']]);
  assert.deepEqual(run({}, 'history'), [['view', 'history']]);
  assert.deepEqual(run({}, 'settings'), [['view', 'settings']]);
  assert.deepEqual(run({ view: 'rules', ready: false }, 'find'), [['find']]);
  assert.equal(run({ locked: true }, 'find'), null);
  assert.deepEqual(run({}, 'previous-region'), [['region', true]]);
  assert.deepEqual(run({ view: 'rules' }, 'save'), [['save']]);
  // Where the button is not, or cannot be pressed, the key has nothing to do
  assert.equal(run({ view: 'history' }, 'review'), null);
  assert.equal(run({ canReview: false }, 'review'), null, 'the filters do not make sense');
  assert.equal(run({ locked: true }, 'review'), null, 'while the file service works');
  assert.equal(run({ ready: false }, 'look-again'), null, 'before the rules load');
  assert.equal(run({ folder: '  ' }, 'look-again'), null, 'with no folder');
  assert.equal(run({ locked: true }, 'choose-folder'), null);
  assert.equal(run({}, 'save'), null, 'Ctrl+S saves the rules in Rules only');
  assert.equal(run({ view: 'rules', locked: true }, 'save'), null);
});

test('no key can move or put back files, in any state of the page', () => {
  const views = VIEWS.map(v => v.id);
  for (const view of views) {
    for (let m = 0; m < 16; m++) {
      const state = { view, locked: !!(m & 1), ready: !!(m & 2), folder: m & 4 ? 'C:\\in' : '', canReview: !!(m & 8) };
      const { ran, actions } = recorder();
      for (const handler of Object.values(shortcutActions(state, actions))) handler?.();
      const names = new Set(ran.map(([name]) => name));
      assert.ok(!names.has('MOVE') && !names.has('UNDO'), JSON.stringify(state));
      for (const name of names) assert.ok(['view', 'choose-folder', 'look', 'find', 'review', 'save', 'region', 'shortcuts'].includes(name), name);
    }
  }
});

// These need a browser to be seen working, so here only that App.tsx still does them.
test('a file service that stops by itself is read out, and what needs it is locked in every view', () => {
  const app = read('src', 'App.tsx');
  assert.match(app, /if \(!serviceDown\) return;\s*setAlertWords\(SERVICE_WORDS\[0\]\);/);
  for (const name of ['HistoryView', 'DuplicatesView', 'SettingsView']) {
    const start = app.indexOf(`<${name}\n`);
    assert.match(app.slice(start, app.indexOf('/>\n', start)), /locked=\{loading \|\| serviceDown\}/, name);
  }
});

test('a history that cannot be read is read out, and its words go with it', () => {
  const app = read('src', 'App.tsx');
  assert.match(app, /const words = spokenWords\(historyProblem\);\s*setAlertWords\(words\);/);
  assert.match(app, /<p role="alert"[^>]*>\{[^}]*historyProblem !== null[^}]*\? alertWords/);
});

test('a page that failed leaves no menu item that does nothing', () => {
  const app = read('src', 'App.tsx');
  const cleared = app.indexOf('useEffect(() => () => { window.electronAPI?.setMenu?.([])');
  assert.ok(cleared >= 0 && cleared < app.indexOf("setMenu?.(enabled ? enabled.split(',') : [])"), 'before the effect that sets them');
});

test('the page gives the keys the handlers that make a plan, never the ones that move or put back', () => {
  const app = read('src', 'App.tsx');
  const start = app.indexOf('const keys = shortcutActions(');
  assert.ok(start >= 0, 'App.tsx makes the table with shortcutActions');
  const call = app.slice(start, app.indexOf('\n  );', start));
  assert.match(app, /useShortcuts\(keys, mac\);/);
  // The menu bar has nothing but these and About
  assert.match(app, /menuActions\(keys, \(\) => setPanel\('about'\), dialogOpen \|\| /);
  assert.match(call, /lookAgain: handleScan,/);
  assert.match(call, /review: handleReview,/);
  assert.match(call, /save: handleSaveConfig,/);
  assert.doesNotMatch(call, /handleApprove|handleUndo|undo\(|runPlan|undoOrganize/);
  // Only the plan dialog's Move runs a plan, and only the Undo buttons and the notice put files back
  assert.equal(app.match(/api\.runPlan\(/g)?.length, 1);
  assert.match(app, /const handleApprove = async \(approved: Plan\) => \{[^]*?api\.runPlan\(approved\.plan_id\)[^]*?\n {2}\};/);
  assert.deepEqual(app.match(/handleApprove\b.*/g), [
    'handleApprove = async (approved: Plan) => {', 'handleApprove(plan)} onCancel={closePlan}',
  ]);
  // Put back in History takes one file, the one whose button it is
  assert.equal(app.match(/api\.undoOrganize\(/g)?.length, 2);
  assert.match(app, /const putBackOne = async \(file: HistoryFile, [^]*?api\.undoOrganize\(file\.run_id, \[file\.item\]\)/);
  assert.deepEqual(app.match(/putBackOne\b.*/g), [
    'putBackOne = async (file: HistoryFile, row: HTMLElement | null) => {', 'putBackOne(file, row); }} onTryAgain={() => { clearProblem(); refreshHistory(); }}',
  ]);
  assert.match(app, /const undo = async \(run: UndoRun\) => \{[^]*?api\.undoOrganize\(run\.id\)/);
  // A reload finds a run that is going on, and never starts one. The mark is read before it is removed.
  const load = app.slice(app.indexOf('const load = async'), app.indexOf('load(true);'));
  assert.match(load, /api\.getJob\(\)/);
  assert.match(load, /const mark = readUndoMark\(\);[^]*const came = undoFromRecord\(mark, [^]*saveUndoMark\(null\)/);
  assert.doesNotMatch(load, /runPlan|undoOrganize|handleApprove|undo\(/);
  // Every Undo all… asks first: Tidy, History, the strip and the receipt only open the question
  assert.equal(app.match(/onUndo(All)?=\{/g).length, 4);
  assert.equal(app.match(/onUndo(All)?=\{(r|\(\)) => askUndo\(/g).length, 4);
  const ask = app.slice(app.indexOf('const askUndo = '), app.indexOf('\n  };', app.indexOf('const askUndo = ')));
  assert.match(ask, /setUndoing\(undoAsked\(asked\)\)/);
  assert.doesNotMatch(ask, /undo\(|undoOrganize/);
  // over the page alone: the plan dialog shows for a plan or a run only
  assert.match(app, /const planOpen = plan !== null \|\| run !== null;/);
  assert.match(app, /\{planOpen && \(\s*<PlanDialog/);
  // and only the button of the question, or of what came of it, puts files back
  assert.deepEqual(app.match(/\bundo\(.*/g), ['undo(next);']);
  assert.match(app, /onPutBack=\{\(\) => \{[^;]*const next = undoing\.run && [^;]*\{ \.\.\.undoing\.run, count: [^;]*: undoing\.run;\s*if \(next\) undo\(next\);/);
  // The plan-making handlers themselves never move a file
  const body = name => app.slice(app.indexOf(`const ${name} = async`), app.indexOf('\n  };', app.indexOf(`const ${name} = async`)));
  for (const name of ['handleScan', 'handleReview', 'handleSaveConfig']) {
    assert.doesNotMatch(body(name), /runPlan|undoOrganize|handleApprove|undo\(/, name);
  }
});

test('the menu bar does what the keys do, only while they can, and nothing over a dialog', () => {
  const state = { view: 'tidy', locked: false, ready: true, folder: 'C:\\in', canReview: true };
  const menu = (over = {}, covered = false) => {
    const { ran, actions } = recorder();
    const items = menuActions(shortcutActions({ ...state, ...over }, actions), () => ran.push(['about']), covered);
    Object.values(items).forEach(run => run());
    return [Object.keys(items), ran.map(([name]) => name)];
  };
  assert.deepEqual(menu(), [['choose-folder', 'look-again', 'shortcuts', 'about'], ['choose-folder', 'look', 'shortcuts', 'about']]);
  assert.deepEqual(menu({ locked: true })[0], ['shortcuts', 'about']);
  assert.deepEqual(menu({ folder: '' })[0], ['choose-folder', 'shortcuts', 'about']);
  assert.deepEqual(menu({}, true), [[], []]);
});

test('the shortcuts dialog names every key that works, with Cmd on a Mac', () => {
  const rows = shortcutRows(false, true);
  // Each row's first key does something, but for those the browser and the window have themselves
  const own = ['Esc', 'Alt or F10', 'Ctrl+Z'];
  const does = new Set(rows.filter(r => !own.includes(r.keys)).map(({ keys }) => {
    const [key] = keys.split(' ');
    const found = shortcutOf(press(key.replace('Ctrl+', ''), key.startsWith('Ctrl+') ? ctrl : {}), false);
    assert.ok(found, keys);
    return found;
  }));
  for (const id of ['choose-folder', 'look-again', 'review', 'find', 'tidy', 'settings', 'save', 'shortcuts', 'next-region']) assert.ok(does.has(id), id);
  assert.deepEqual(rows.map(r => r.keys).slice(-3), ['F6', 'Alt or F10', 'Ctrl+Z']);
  const mac = shortcutRows(true, true).map(r => r.keys);
  assert.ok(mac.includes('Cmd+1 to Cmd+4') && !mac.some(k => /Ctrl|Alt/.test(k)), 'the menu bar of a Mac is always there');
  assert.ok(!shortcutRows(false, false).some(r => /Alt/.test(r.keys)), 'a browser tab has no menu bar of ours');
});

test('F6 goes round the nav pane, the page and the strip, and Shift+F6 the other way', () => {
  assert.deepEqual([0, 1, 2].map(i => nextRegion(i, 3, false)), [1, 2, 0]);
  assert.deepEqual([0, 1, 2].map(i => nextRegion(i, 3, true)), [2, 0, 1]);
  // From outside every region, for example after a click on empty space
  assert.equal(nextRegion(-1, 3, false), 0);
  assert.equal(nextRegion(-1, 3, true), 2);
});

test('the window title says where you are, with an en dash between it and the app name', () => {
  const dl = 'C:\\Users\\you\\Downloads';
  assert.equal(windowTitle('tidy', '', null), 'FrostSweep');
  assert.equal(windowTitle('tidy', '   ', null), 'FrostSweep');
  assert.equal(windowTitle('tidy', dl, null), 'Downloads – FrostSweep');
  assert.equal(windowTitle('tidy', `${dl}\\`, null), 'Downloads – FrostSweep');
  assert.equal(windowTitle('tidy', '/home/you/Downloads', null), 'Downloads – FrostSweep');
  for (const [view, title] of [['history', 'History'], ['duplicates', 'Duplicates'], ['rules', 'Rules'], ['settings', 'Settings']]) {
    assert.equal(windowTitle(view, dl, null), `${title} – FrostSweep`);
  }
  assert.ok(!/ - /.test(windowTitle('rules', dl, null)), 'an en dash, not a hyphen');
});

test('while FrostSweep works, the title says what it does, in any view', () => {
  const dl = 'C:\\Users\\you\\Downloads';
  assert.equal(windowTitle('tidy', dl, { doing: 'look', folder: dl }), 'Looking through Downloads – FrostSweep');
  assert.equal(windowTitle('rules', dl, { doing: 'plan', folder: dl }), 'Looking through Downloads – FrostSweep');
  // Before the first file, the totals only
  assert.equal(windowTitle('tidy', dl, { doing: 'move', count: 212 }), 'Moving 212 files – FrostSweep');
  assert.equal(windowTitle('settings', dl, { doing: 'move', count: 1 }), 'Moving 1 file – FrostSweep');
  assert.equal(windowTitle('history', dl, { doing: 'undo', count: 211 }), 'Putting back 211 files – FrostSweep');
  // Then the file it has come to, and the receipt when it has ended
  assert.equal(windowTitle('tidy', dl, { doing: 'move', count: 212, file: 121, total: 212 }), 'Moving 121 of 212 – FrostSweep');
  assert.equal(windowTitle('history', dl, { doing: 'undo', count: 40, file: 12, total: 40 }), 'Putting back 12 of 40 – FrostSweep');
  assert.equal(windowTitle('tidy', dl, { doing: 'done', count: 211 }), 'Done: 211 moved – FrostSweep');
  assert.equal(windowTitle('tidy', dl, { doing: 'stopped', count: 121 }), 'Stopped: 121 moved – FrostSweep');
  assert.equal(windowTitle('tidy', dl, { doing: 'done', count: null }), 'Downloads – FrostSweep');
  // Short jobs keep the title of the view
  assert.equal(windowTitle('duplicates', dl, { doing: 'copies', folder: dl }), 'Duplicates – FrostSweep');
  assert.equal(windowTitle('rules', dl, { doing: 'save-rules' }), 'Rules – FrostSweep');
});

const RUN = { id: 'r1', started: '2026-12-24T14:02:11', folder: 'C:\\Users\\you\\Downloads', count: 211 };
const NOW = new Date(2026, 11, 24, 18, 0);

test('the strip promises that nothing moves without approval, before and after a run', () => {
  const promise = {
    kind: 'promise', button: null,
    long: 'Nothing moves until you approve a plan. Every run can be undone, even after a restart.',
    short: 'Nothing moves until you approve. Every run can be undone.',
  };
  for (const view of VIEWS.map(v => v.id)) assert.deepEqual(stripFor(view, false, null, null, NOW), promise, view);
  // Tidy and History have their own way to the run, so they do not repeat "Undo all…".
  assert.deepEqual(stripFor('tidy', false, RUN, RUN.count, NOW), promise);
  assert.deepEqual(stripFor('history', false, RUN, RUN.count, NOW), promise);
});

test('in Duplicates, Rules and Settings the strip names the last run and offers Undo all…', () => {
  const when = formatWhen(RUN.started, NOW);
  assert.ok(when.startsWith('today at '), when);
  for (const view of ['duplicates', 'rules', 'settings']) {
    assert.deepEqual(stripFor(view, false, RUN, RUN.count, NOW), {
      kind: 'last-run', button: 'Undo all…',
      long: `Last run ${when}: moved 211 files from Downloads. Every run can be undone.`,
      short: `Last run ${when}: 211 moved.`,
    }, view);
  }
  assert.match(stripFor('rules', false, { ...RUN, count: 1 }, 1, NOW).long, /: moved 1 file from Downloads\./);
  // Some files can be back already: the strip says how many the run moved, or only what can go back
  const partly = stripFor('rules', false, { ...RUN, count: 2, back: 43 }, 45, NOW);
  assert.match(partly.long, /: moved 45 files from Downloads\./);
  assert.equal(partly.button, 'Put back the rest…', 'as Tidy and History call it');
  const unknown = stripFor('rules', false, { ...RUN, count: 2 }, null, NOW);
  assert.equal(unknown.long, `Last run ${when}: 2 files from Downloads can go back. Every run can be undone.`);
  assert.equal(unknown.short, `Last run ${when}: 2 can go back.`);
});

test('when the file service is not running, the strip says so in every view, with nothing to press', () => {
  for (const view of VIEWS.map(v => v.id)) {
    assert.deepEqual(stripFor(view, true, RUN, RUN.count, NOW), {
      kind: 'service', button: null,
      long: 'The file service is not running. Nothing can move until it restarts.',
      short: 'The file service is not running.',
    }, view);
  }
});

const line = (id, message, view) => ({ id, time: '14:02:11', message, level: 'info', view });

test('a result is read out wherever the person is, and shown in the view that made it', () => {
  const last = line(7, 'Plan ready. 28 files can go into 7 folders.', 'tidy');
  assert.deepEqual(statusFor({ view: 'tidy', last, noticeLine: null, connecting: false }),
    { visible: last.message, spoken: last.message });
  for (const view of ['history', 'duplicates', 'rules', 'settings']) {
    assert.deepEqual(statusFor({ view, last, noticeLine: null, connecting: false }), { visible: '', spoken: last.message }, view);
  }
  const copies = line(8, 'Found 2 sets of exact copies and 0 sets of files with the same name.', 'duplicates');
  assert.equal(statusFor({ view: 'duplicates', last: copies, noticeLine: null, connecting: false }).visible, copies.message);
  assert.equal(statusFor({ view: 'rules', last: copies, noticeLine: null, connecting: false }).visible, '');
  // A line no view wrote, such as the one when the file service answers at last, shows on Tidy
  const back = line(9, 'Connected to the file service.', null);
  assert.equal(statusFor({ view: 'tidy', last: back, noticeLine: null, connecting: false }).visible, back.message);
  assert.equal(statusFor({ view: 'settings', last: back, noticeLine: null, connecting: false }).visible, '');
  assert.deepEqual(statusFor({ view: 'tidy', last: undefined, noticeLine: null, connecting: false }), { visible: '', spoken: '' });
});

test('a result that another region reads out is shown, but the status region does not say it again', () => {
  // The end of a look on Tidy: the summary card reads it, and once is enough
  const looked = { ...line(10, 'Looked through C:\\in.', 'tidy'), quiet: true };
  assert.deepEqual(statusFor({ view: 'tidy', last: looked, noticeLine: null, connecting: false }),
    { visible: looked.message, spoken: '' });
  // The same result while the person is elsewhere, as after Undo in History, is said
  const elsewhere = line(11, 'Looked through C:\\in.', 'tidy');
  assert.equal(statusFor({ view: 'history', last: elsewhere, noticeLine: null, connecting: false }).spoken, elsewhere.message);
});

test('the words of a notice are not said twice, not even once the notice is gone', () => {
  const error = line(5, 'C:\\in\\gone is no longer there. It may have been moved or renamed.', 'duplicates');
  // An error is read out by the alert, so the status says nothing
  assert.deepEqual(statusFor({ view: 'duplicates', last: error, noticeLine: { id: 5, danger: true }, connecting: false }),
    { visible: '', spoken: '' });
  // A warning has no alert, so the status reads it, but the screen shows it only in the notice
  const warning = line(6, 'FrostSweep is already moving files. Try again when it has finished.', 'tidy');
  assert.deepEqual(statusFor({ view: 'tidy', last: warning, noticeLine: { id: 6, danger: false }, connecting: false }),
    { visible: '', spoken: warning.message });
  // A newer line is shown again
  const next = line(7, 'Found 3 files of 2 file types.', 'tidy');
  assert.equal(statusFor({ view: 'tidy', last: next, noticeLine: { id: 6, danger: false }, connecting: false }).visible, next.message);
});

test('while the rules load, the views that need them say so, unless a notice says why they cannot', () => {
  const words = 'Connecting to the file service.';
  const at = view => statusFor({ view, last: undefined, noticeLine: null, connecting: true });
  assert.deepEqual(at('tidy'), { visible: words, spoken: words });
  assert.equal(at('duplicates').visible, words);
  assert.equal(at('rules').visible, `${words} The rules appear when it answers.`);
  assert.equal(at('history').visible, '', 'History has its own sentence');
  assert.equal(at('settings').visible, '');
  // The file service is not running: its notice is the only message, in every view
  const down = line(1, "FrostSweep's file service is not running. Your files are safe. Restart the file service to continue.", null);
  for (const view of VIEWS.map(v => v.id)) {
    assert.deepEqual(statusFor({ view, last: down, noticeLine: { id: 1, danger: true }, connecting: false }), { visible: '', spoken: '' }, view);
  }
});

test('the computer is named the way its system names it', () => {
  assert.deepEqual(['win32', 'darwin', 'linux'].map(thisComputer), ['this PC', 'this Mac', 'this computer']);
});

// The layout is CSS, so its rules are checked where they are written. The frame is Frost's, and
// src/frost/test.mjs checks that file. Here is what the app adds, and that it uses the frame.
const CSS = read('src', 'App.css').replace(/\/\*[\s\S]*?\*\//g, '');
const FROST = read('src', 'frost', 'frost.css').replace(/\/\*[\s\S]*?\*\//g, '');
function rule(css, selector) {
  const at = css.search(new RegExp(`(^|[}\\s,])${selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\{`));
  assert.ok(at >= 0, `a rule for ${selector}`);
  const start = css.indexOf('{', at);
  return css.slice(start + 1, css.indexOf('}', start));
}
/** What is in every block of this query, one after the other. */
function blocks(css, query) {
  const found = [];
  for (let at = css.indexOf(`${query} {`); at >= 0; at = css.indexOf(`${query} {`, at + 1)) {
    let depth = 0;  // the block ends where its braces balance
    for (let i = css.indexOf('{', at); i < css.length; i++) {
      if (css[i] === '{') depth++;
      else if (css[i] === '}' && --depth === 0) { found.push(css.slice(css.indexOf('{', at) + 1, i)); break; }
    }
  }
  assert.ok(found.length > 0, query);
  return found.join('\n');
}
const NARROW = '@media screen and (max-width: 47.5em)';

test('the window is the Frost frame: brand, top bar, nav pane, and the work area with the page over the strip', () => {
  const app = read('src', 'App.tsx');
  const frame = ['className="fr-app"', '<AppNav', 'className="fr-work work"', '<main id="app-page" tabIndex={-1} className="fr-scroll"',
    'className="fr-page"', '<PromiseStrip'].map(part => app.indexOf(part));
  assert.ok(frame.every((at, i) => at > (frame[i - 1] ?? 0)), String(frame));
  const nav = read('src', 'components', 'AppNav.tsx');
  const parts = ['className="fr-brand"', 'className="fr-top"', 'className="fr-field fr-search"', 'className="fr-side"', 'className="fr-nav places"',
    'className="fr-nav fr-side-end"'].map(part => nav.indexOf(part));
  assert.ok(parts.every((at, i) => at > (parts[i - 1] ?? 0)), String(parts));
  assert.match(rule(CSS, '.work'), /grid-template:\s*minmax\(0, 1fr\) auto/, 'the strip stays in view under the page');
  assert.match(rule(FROST, '.fr-scroll'), /overflow:\s*auto;/, 'the page scrolls on its own');
  assert.match(rule(CSS, '.strip-short'), /display:\s*none;/, 'a wide window shows the long text');
});

test('in a narrow window the pane is a bar at the bottom with every word, and the strip has its short text', () => {
  const narrow = blocks(CSS, NARROW);
  assert.match(rule(narrow, '.strip-long'), /display:\s*none;/);
  assert.match(rule(narrow, '.strip-short'), /display:\s*inline;/);
  const frame = blocks(FROST, NARROW);
  assert.match(rule(frame, '.fr-side'), /grid-area:\s*3 \/ 1 \/ auto \/ -1;/);
  assert.match(rule(frame, '.fr-search-close'), /display:\s*inline-flex;/, 'the field becomes a button');
  // Frost hides what is marked as extra behind More. There is no More here, so nothing may be.
  const nav = read('src', 'components', 'AppNav.tsx');
  assert.doesNotMatch(nav, /fr-nav-extra|fr-nav-more|fr-hide-narrow/);
  assert.match(rule(narrow, '.items > li > :is(.acts, .state)'), /grid-column:\s*2;/, 'list actions move under the text');
});

test('in a low window, as at 400% zoom, the top bar and the strip scroll away with the page', () => {
  const low = blocks(FROST, '@media screen and (max-height: 28.75em)');
  assert.match(rule(low, '.fr-app'), /height:\s*auto;\s*min-height:\s*100dvh;/);
  assert.match(rule(low, '.fr-work'), /overflow:\s*visible;/);
  assert.match(rule(low, '.fr-scroll'), /overflow:\s*visible;/, 'the window scrolls, not the page alone');
  // The app's own rules for the work area come later, so they must not bring the inner scrolling back
  for (const own of ['.work', '.work > .fr-scroll']) assert.doesNotMatch(rule(CSS, own), /overflow|(?<!min-)height:(?!\s*auto)/, own);
});

test('a low window keeps the frame of a dialog, and only a very low one scrolls all of it, with Stop in sight', () => {
  // The usual window at 200% zoom is 360 px high: the title, Stop and the buttons stay
  const low = blocks(CSS, '@media screen and (min-height: 20.01em) and (max-height: 28.75em)');
  assert.match(rule(low, 'dialog.fr-dialog'), /overflow:\s*hidden;/);
  assert.match(rule(low, '.fr-dialog-body'), /min-height:\s*0;\s*overflow:\s*auto;/);
  const lowest = blocks(CSS, '@media screen and (max-height: 20em)');
  assert.match(rule(lowest, '.dlg-tools'), /position:\s*static;/);
  assert.match(rule(lowest, '.dlg-live'), /position:\s*sticky;\s*top:\s*0;/);
  assert.match(rule(lowest, '.now-line'), /max-height:/, 'a very long name does not fill the window');
  assert.doesNotMatch(blocks(CSS, '@media screen and (max-height: 28.75em)'), /dlg-tools|dlg-body/);
});

test('the save bar leaves room for what has the focus over it, also with two lines', () => {
  const room = css => Number(/scroll-padding-bottom:\s*([\d.]+)rem/.exec(rule(css, '.fr-scroll:has(.savebar)'))[1]) * 16;
  // Measured: it covers 66 px, and 100 px where its buttons wrap. The ring is 4 px.
  assert.ok(room(CSS) >= 70);
  const wrapped = blocks(CSS, '@media screen and (max-width: 30em)');
  assert.ok(room(wrapped) >= 104);
  assert.ok(CSS.indexOf('.fr-scroll:has(.savebar)') < CSS.indexOf('@media screen and (max-width: 30em)'), 'the later rule wins');
});

test('every search field can be emptied with the mouse', () => {
  const hides = [...`${CSS}${FROST}`.matchAll(/([^{};]+)\{\s*display:\s*none;\s*\}/g)].map(m => m[1].trim()).filter(s => s.includes('search-cancel'));
  assert.deepEqual(hides, ['.fr-field-large > input::-webkit-search-cancel-button']);
  // The one without the cross of the browser has a button that clears it
  const users = readdirSync(join(FRONTEND, 'src'), { recursive: true }).filter(f => f.endsWith('.tsx') && read('src', f).includes('fr-field-large'));
  assert.deepEqual(users.map(f => f.replaceAll('\\', '/')), ['views/HistoryView.tsx']);
  assert.match(read('src', 'views', 'HistoryView.tsx'), /onClick=\{\(\) => \{ p\.onQuery\(''\);[\s\S]{0,200}Clear/);
});

test('small parts of the look that are easy to lose', () => {
  assert.match(rule(CSS, 'input[type=date].fr-field'), /display:\s*block;/, 'the calendar icon stands at the end of the field');
  assert.match(rule(CSS, '.fr-head h1 + p'), /margin-top:\s*var\(--fr-space-1\);/, 'the ring of the title does not cross the words under it');
  assert.match(rule(blocks(CSS, NARROW), '.rows tr:has(+ .child)'), /border-bottom-color:\s*transparent;/, 'no line cuts through files that are kept together');
  assert.match(rule(CSS, '.savebar::after'), /var\(--fr-clear\)/, 'no cut-off words show under the save bar');
});

test('every view starts with a heading that can take the focus', () => {
  const views = readdirSync(join(FRONTEND, 'src', 'views')).filter(f => f.endsWith('.tsx')).sort();
  assert.deepEqual(views, ['DuplicatesView.tsx', 'HistoryView.tsx', 'RulesView.tsx', 'SettingsView.tsx', 'TidyView.tsx']);
  for (const file of views) {
    const headings = read('src', 'views', file).match(/<h1\b[^>]*>/g) ?? [];
    assert.equal(headings.length, 1, `${file} has one h1`);
    assert.match(headings[0], /tabIndex=\{-1\}/, file);
    // A heading hidden from sight shows while the keyboard has it, or its focus ring could not be seen
    if (/\bsr-only\b/.test(headings[0])) assert.match(headings[0], /\bfocus-visible:not-sr-only\b/, file);
  }
  // The shell looks for the heading inside the page, and F6 for the three regions, by these ids.
  const shell = ['App.tsx', 'components/AppNav.tsx', 'components/PromiseStrip.tsx'].map(f => read('src', f)).join('\n');
  for (const id of ['app-nav', 'app-page', 'app-strip']) assert.ok(shell.includes(`id="${id}"`), id);
  assert.ok(read('src', 'App.tsx').includes("'#app-page h1'"));
  assert.match(read('src', 'hooks', 'useShortcuts.ts'), /'app-nav'[\s\S]*'app-page'[\s\S]*'app-strip'/);
});

test('the unused template files are gone', () => {
  for (const file of ['src/assets/hero.png', 'src/assets/react.svg', 'src/assets/vite.svg', 'public/icons.svg']) {
    assert.ok(!existsSync(join(FRONTEND, file)), file);
  }
});
