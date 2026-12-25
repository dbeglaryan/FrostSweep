// Run with: npm test
// History: the state of each run, where a moved file is now, and what the buttons of the view offer.
// Vite reads the components and React writes them as text, so this needs no browser.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';
import { findMoved, getHistory, getRun, undoOrganize } from '../src/api/client.ts';
import {
  fileLines, foundLine, putBackWords, receiptOfRecord, runLine, runState, undoRunOf, unreadableNotice,
} from '../src/lib/history.ts';
import { formatWhen } from '../src/lib/format.ts';
import { receiptText, receiptTitle } from '../src/lib/run.ts';

const NOW = new Date(2026, 11, 24, 15, 0);
const IN = 'C:\\Users\\you\\Downloads';
const run = over => ({
  id: 'r1', started: '2026-12-18T09:15:00', folder: IN, moved: 64, can_go_back: 64, back: 0, gone: 0, stayed: 0, put_back: null, ...over,
});
const file = over => ({
  run_id: 'r1', item: 3, started: '2026-12-24T14:02:11', name: 'invoice.pdf', was: `${IN}\\invoice.pdf`,
  now: `${IN}\\Documents\\invoice.pdf`, category: 'documents', state: 'moved', put_back: null, later_run: null, ...over,
});

let vite;
const parts = {};
before(async () => {
  vite = await createServer({
    root: fileURLToPath(new URL('..', import.meta.url)), appType: 'custom', logLevel: 'error',
    // A cache of its own: the test files run at the same time, and would replace each other's
    cacheDir: 'node_modules/.vite/test-history',
    server: { middlewareMode: true, hmr: false, ws: false, watch: null }, optimizeDeps: { noDiscovery: true },
  });
  for (const [name, path] of Object.entries({
    HistoryView: 'views/HistoryView', AppNav: 'components/AppNav', PlanDialog: 'components/PlanDialog',
  })) parts[name] = (await vite.ssrLoadModule(`/src/${path}.tsx`)).default;
});
after(() => vite?.close());

const text = html => html.replace(/<[^>]*>/g, ' ').replace(/&quot;/g, '"').replace(/\s+/g, ' ').trim();
const buttons = html => [...html.matchAll(/<button[^>]*>(.*?)<\/button>/g)].map(m => text(m[1]));
const nothing = () => {};
const view = ({ history = {}, ...over } = {}) => renderToStaticMarkup(createElement(parts.HistoryView, {
  notice: null, status: null, computer: 'this PC', mac: false, platform: 'win32', query: '', locked: false, serviceDown: false, notes: new Map(), focusField: 0,
  history: { runs: [run()], unreadable: 0, found: null, problem: null, showMore: async () => {}, ...history },
  onShow: async () => null, onCopyPath: async () => '', onQuery: nothing, onUndo: nothing, onReceipt: nothing, onPutBack: nothing,
  onTryAgain: nothing, onChooseFolder: nothing, ...over,
}));

test('a run says in words whether its files can go back, with the button that does it', () => {
  const state = over => { const s = runState(run(over), NOW, 'en-GB'); return [s.kind, s.words, s.button]; };
  assert.deepEqual(state(), ['undoable', 'Can be undone', 'Undo all…']);
  assert.deepEqual(state({ moved: 23, can_go_back: 0, back: 23, put_back: '2026-12-10T18:52:00' }), ['back', 'Put back on 10 December 2026, 18:52', null]);
  assert.deepEqual(state({ can_go_back: 0, back: 64, put_back: '2026-12-24T14:10:00' }), ['back', 'Put back today at 14:10', null]);
  // A date can start with its month
  assert.equal(runState(run({ can_go_back: 0, back: 64, put_back: '2026-12-10T18:52:00' }), NOW, 'en-US').words, 'Put back on December 10, 2026, 6:52 PM');
  assert.equal(runState(run({ can_go_back: 0, back: 64, put_back: '2026-12-23T18:52:00' }), NOW, 'en-US').words, 'Put back yesterday at 6:52 PM');
  assert.deepEqual(state({ can_go_back: 0, back: 64 }), ['back', 'Put back', null], 'a record of an earlier version');
  assert.deepEqual(state({ moved: 1140, can_go_back: 1128, back: 12 }), ['partly', 'Partly put back: 12 of 1,140', 'Put back the rest…']);
  assert.deepEqual(state({ can_go_back: 0, back: 60, gone: 4 }), ['partly', 'Partly put back: 60 of 64', null], 'nothing is left to put back');
  assert.deepEqual(state({ can_go_back: 0, gone: 64 }), ['gone', 'Its files are no longer there', null]);
  assert.equal(runLine(run({ moved: 211, stayed: 1 })), 'Downloads · 211 moved, 1 did not');
  assert.equal(runLine(run({ stayed: null })), 'Downloads · 64 moved');
  assert.deepEqual(undoRunOf(run({ can_go_back: 52, back: 12 })),
    { id: 'r1', started: '2026-12-18T09:15:00', folder: IN, count: 52, moved: 64, back: 12, stayed: 0, not_reached: undefined });
});

test('a file says where it is now and where it was, also when nothing proves where a later run put it', () => {
  const lines = over => fileLines(file(over), NOW, 'en-GB').map(w => `${w.before}${w.path ?? ''}${w.after ?? ''}`);
  assert.deepEqual(fileLines(file(), NOW).map(w => w.path), [`${IN}\\Documents`, IN], 'the paths alone, for the font of paths');
  assert.deepEqual(lines(), [`Now in ${IN}\\Documents`, `Was in ${IN} · moved today at 14:02`]);
  assert.deepEqual(lines({ now: `${IN}\\Documents\\invoice_1.pdf` })[0], `Now in ${IN}\\Documents, called invoice_1.pdf`);
  assert.deepEqual(lines({ state: 'back', now: `${IN}\\invoice.pdf` }), [`Back in ${IN}`, 'Moved today at 14:02, then put back']);
  assert.equal(lines({ state: 'missing' })[0], `No longer in ${IN}\\Documents`);
  const later = { state: 'moved_again', later_run: { run_id: 'r2', started: '2026-12-24T14:30:00' } };
  assert.deepEqual(lines({ ...later, now: null })[0], 'Moved on by the run of today at 14:30, or changed since');
  assert.deepEqual(lines({ ...later, now: 'D:\\Far\\invoice.pdf' }), ['Now in D:\\Far', `Was in ${IN} · moved today at 14:02, and again today at 14:30`]);
});

test('what was found is counted, and said when nothing was', () => {
  assert.equal(foundLine('invoice', 3, false), '3 files match "invoice"');
  assert.equal(foundLine('invoice', 1, false), '1 file matches "invoice"');
  assert.equal(foundLine('img', 1000, true, 'en-US'), 'More than 1,000 files match "img"');
  assert.equal(foundLine('x', 0, false), 'No moved file matches "x".');
  assert.equal(putBackWords('a.pdf', null), 'Put back a.pdf.');
  assert.match(putBackWords('a.pdf', `${IN}\\a (restored).pdf`), /now called a \(restored\)\.pdf\.$/);
  assert.equal(unreadableNotice(0, 'this PC'), null);
  assert.match(unreadableNotice(2, 'this PC').title, /^2 records could not be read\.$/);
});

test('every run has its receipt, and only one whose files can go back has Undo', () => {
  const html = view({ history: { runs: [run(), run({ id: 'r0', can_go_back: 0, back: 64 }), run({ id: 'ra', can_go_back: 4, back: 60 })] } });
  assert.deepEqual(buttons(html), ['Undo all…', 'Receipt', 'Receipt', 'Put back the rest…', 'Receipt']);
  assert.ok(html.includes(`aria-label="Undo all… ${formatWhen(run().started)}`), 'each button names its run');
  assert.ok(buttons(view({ locked: true })).length === 2 && !/<button(?![^>]*disabled)/.test(view({ locked: true })));
});

test('each state of a run has its icon, and only one with files to put back has the arrow of Undo', () => {
  const icon = over => /<span class="state [^>]*><svg[^>]*class="[^"]*lucide-([a-z0-9-]+)/.exec(view({ history: { runs: [run(over)] } }))[1];
  const gone = icon({ can_go_back: 0, gone: 64 });
  assert.match(gone, /slash/);
  assert.deepEqual([icon({ can_go_back: 0, back: 64 }), icon({ can_go_back: 4, back: 60 })], ['undo-2', 'undo-2']);
  assert.equal(new Set([gone, icon(), 'undo-2']).size, 3);
});

test('a found file can be shown and put back, and one that is back or gone cannot go back', () => {
  const files = [file(), file({ item: 4, state: 'back' }), file({ item: 5, state: 'missing' }), file({ item: 6, state: 'moved_again', now: null })];
  const found = { query: 'invoice', files, total: 120, more: false };
  const html = view({ query: 'invoice', history: { found } });
  assert.deepEqual(buttons(html).slice(0, 5), ['Clear', 'Show in folder', 'Put back', 'Show in folder', 'Show 50 more']);
  assert.match(html, /<div role="status"><h2 id="found-title"[^>]*>120 files match &quot;invoice&quot;<\/h2><\/div>/);
  assert.match(text(html), /Showing 4 of 120 files\./);
  assert.match(html, /aria-label="Put back invoice\.pdf"/);
  const noted = view({ query: 'invoice', history: { found }, notes: new Map([['r1 3', 'invoice.pdf is open in another program.']]) });
  assert.match(noted, /<p class="note">invoice\.pdf is open in another program\.<\/p>/);
  const none = view({ query: 'zzz', history: { found: { query: 'zzz', files: [], total: 0, more: false } } });
  assert.match(text(none), /No moved file matches "zzz"\. Check the spelling, or type a shorter part of the name\./);
  // A browser cannot show a folder
  assert.ok(buttons(view({ query: 'invoice', history: { found }, onShow: null })).includes('Copy path'));
});

test('the region that reads out what was found is there before anything is', () => {
  assert.match(view(), /<div role="status"><\/div>/);
});

test('while the file service is down, what was found for other words does not show under the new ones', () => {
  const found = { query: 'invoice', files: [file()], total: 1, more: false };
  const down = over => text(view({ serviceDown: true, locked: true, ...over }));
  const goesOn = /The search goes on when the file service is running\./;
  assert.match(down({ query: 'photo', history: { found } }), goesOn);
  assert.doesNotMatch(down({ query: 'photo', history: { found } }), /invoice/);
  assert.match(down({ query: 'photo' }), goesOn);
  assert.match(down({ query: ' invoice ', history: { found } }), /1 file matches "invoice"/);
  for (const over of [{ query: ' invoice ', history: { found } }, { query: '' }]) assert.doesNotMatch(down(over), goesOn);
  // It answers soon, so nothing jumps meanwhile
  assert.match(text(view({ query: 'photo', history: { found } })), /1 file matches "invoice"/);
});

test('two runs of the same minute differ by the folder that is read after their names', () => {
  const html = view({ history: { runs: [run(), run({ id: 'r2', folder: 'C:\\Users\\you\\Desktop' })] } });
  for (const [id, folder] of [['r1', 'Downloads'], ['r2', 'Desktop']]) {
    assert.match(html, new RegExp(`<div id="run-${id}"[^>]*>${folder} · 64 moved`));
    assert.equal(html.match(new RegExp(`<(h3|button)[^>]*aria-describedby="run-${id}"`, 'g')).length, 3, 'its heading and both buttons');
  }
});

test('without runs there is nothing to search, and a history that cannot be read says so', () => {
  const empty = view({ history: { runs: [] } });
  assert.match(text(empty), /No runs yet When you tidy a folder, every move is recorded here/);
  assert.deepEqual(buttons(empty), ['Choose a folder to tidy']);
  assert.doesNotMatch(empty, /<input/);
  const problem = { kind: 'journal', tone: 'danger', title: 'FrostSweep could not read the history.', text: 'T.', action: null, detail: '' };
  const failed = view({ history: { runs: null, problem } });
  assert.match(text(failed), /could not read the history\. T\. Try again$/);
  assert.match(text(view({ history: { unreadable: 1 } })), /1 record could not be read\. It is still on this PC/);
});

test('the receipt of a run that was stopped says so, also from its record', () => {
  // Not where they are: a later run can have moved them
  const receipt = receiptOfRecord({ run: run({ moved: 3011, stayed: 3230, not_reached: 3229 }), folders: [] });
  assert.equal(receiptTitle(receipt, 'en-US'), 'Stopped after 3,011 files');
  assert.match(receiptText(receipt, NOW, 'en-US'), / 3,011 files moved before you pressed Stop\. 3,230 files did not move\.$/);
});

test('the receipt of a run comes from its record, with the folders and what stayed', () => {
  const folders = [{ folder: `${IN}\\Documents`, categories: ['documents'], files: 60 }, { folder: `${IN}\\Images`, categories: ['image'], files: 4 }];
  const receipt = receiptOfRecord({ run: run({ stayed: 2 }), folders });
  assert.equal(receiptTitle(receipt), 'Moved 64 files');
  assert.equal(receiptText(receipt, NOW, 'en-GB'), `18 December 2026, 09:15, from ${IN}. 2 files did not move. Nothing was replaced or deleted.`);
  const html = renderToStaticMarkup(createElement(parts.PlanDialog, {
    plan: null, phase: 'done', receipt, recursive: false, filterText: '', computer: 'this PC', mac: false, platform: 'win32', canUndo: true, putBack: 0,
    onShow: null, onOpenFolder: async () => null, onCopyPath: async () => '',
  }));
  assert.match(text(html), /Where they went .*60 files Open folder .*4 files Open folder/);
  assert.deepEqual(buttons(html), ['Close', 'Open folder', 'Open folder', 'Undo all…', 'Save receipt…', 'Done']);
});

test('the nav pane has the field with its key, and a button for it in a narrow window', () => {
  const html = renderToStaticMarkup(createElement(parts.AppNav, { view: 'tidy', onChoose: nothing, onFind: nothing, mac: false }));
  assert.match(html, /<form role="search"[^>]*>.*<input[^>]*aria-label="Where did it go\?"[^>]*aria-keyshortcuts="Control\+F"[^>]*\/><kbd[^>]*>Ctrl\+F<\/kbd><\/form>/);
  assert.match(html, /<button[^>]*aria-label="Where did it go\?"[^>]*fr-search-open/);
});

test('the requests name the run, its items and what is looked for', async () => {
  const sent = [];
  globalThis.window = {};
  const real = globalThis.fetch;
  globalThis.fetch = async (url, opts) => { sent.push([opts.method ?? 'GET', url.replace(/^.*?\/api/, '/api'), opts.body]); return { ok: true, json: async () => ({}) }; };
  try {
    await getHistory(200, 50);
    await findMoved('a&b=ü', 0, 50);
    await getRun('r 1');
    await undoOrganize('r1');
    await undoOrganize('r1', [3]);
  } finally {
    globalThis.fetch = real;
    delete globalThis.window;
  }
  assert.deepEqual(sent, [
    ['GET', '/api/history?offset=200&limit=50', undefined],
    ['GET', '/api/history?query=a%26b%3D%C3%BC&offset=0&limit=50', undefined],
    ['GET', '/api/history?run_id=r%201&limit=1', undefined],
    ['POST', '/api/undo', '{"run_id":"r1"}'],
    ['POST', '/api/undo', '{"run_id":"r1","items":[3]}'],
  ]);
});
