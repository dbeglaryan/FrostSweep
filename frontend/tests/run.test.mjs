// Run with: npm test
// A run in the plan dialog: how far it is, Stop, and the receipt. The counts are those of the file
// service, so these tests give the page its answers and read what it says.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';
import { ApiError } from '../src/api/client.ts';
import { moveGroups } from '../src/lib/plan.ts';
import {
  apartNotice, doneLine, doneShare, groupProgress, groupState, itemOf, lookedLine, movingTitle, nowMoving, puttingBackTitle,
  readRunMark, receiptFromRecord, receiptOf, receiptText, receiptTitle, saveRunMark, squareLine, squaresOf, stayedLine, stopJob, undoIdOf,
} from '../src/lib/run.ts';

let vite;
let PlanDialog;
before(async () => {
  vite = await createServer({
    root: fileURLToPath(new URL('..', import.meta.url)), appType: 'custom', logLevel: 'error',
    // A cache of its own: the test files run at the same time, and would replace each other's
    cacheDir: 'node_modules/.vite/test-run',
    server: { middlewareMode: true, hmr: false, ws: false, watch: null }, optimizeDeps: { noDiscovery: true },
  });
  PlanDialog = (await vite.ssrLoadModule('/src/components/PlanDialog.tsx')).default;
});
after(() => vite?.close());

const IN = 'C:\\Users\\you\\Downloads';
const NOW = new Date(2026, 11, 24, 18, 0);
const item = (name, folder, over = {}) => ({
  source: `${IN}\\${name}`, target: `${IN}\\${folder}\\${name}`, category: folder.toLowerCase(), size: 1, renamed: false, ...over,
});
// In the order of the plan, which is not that of the groups
const ITEMS = [item('a.pdf', 'Documents'), item('1.jpg', 'Images'), item('2.jpg', 'Images'), item('b.pdf', 'Documents'), item('3.jpg', 'Images')];
const STAYS = { source: `${IN}\\site`, reason: 'Project folder, kept whole (.git)', match: null, code: 'project' };
const PLAN = {
  plan_id: 'p', folder: IN, total: 5, total_size_bytes: 5, filtered_out: 0, items: ITEMS, skipped: [STAYS],
  left_alone: { counts: {}, items: [], total: 0 },
};
const job = (current, over = {}) => ({
  running: true, id: 'j', kind: 'organize', current, total: 5, file: current ? ITEMS[current - 1]?.source ?? 'x' : null, cancelled: false, ...over,
});
const result = (moved, late = [], errors = [], stopped = false) => ({
  left_alone: PLAN.left_alone, dry_run: false, total_processed: 6, total_moved: moved.length, total_size_bytes: moved.length, log_data: [],
  moves: moved.map(i => [ITEMS[i].source, ITEMS[i].target]), created_dirs: [], skipped: [STAYS, ...late], errors, stopped,
});
const late = (i, code) => ({ source: ITEMS[i].source, reason: code, match: null, code });
const draw = over => renderToStaticMarkup(createElement(PlanDialog, {
  plan: PLAN, recursive: true, filterText: '', computer: 'this PC', mac: false, platform: 'win32',
  onShow: async () => null, onOpenFolder: async () => null, ...over,
}));
const words = html => html.replace(/<[^>]*>/g, '');
const buttons = html => [...html.matchAll(/<button[^>]*>(.*?)<\/button>/g)].map(m => m[1].replace(/<[^>]*>/g, '').trim());

test('the file it has come to is not done yet', () => {
  assert.equal(movingTitle(null, 212, 'en-US'), 'Moving 212 files');
  assert.equal(movingTitle(job(0, { total: null }), 1, 'en-US'), 'Moving 1 file');
  assert.equal(movingTitle(job(128, { total: 1212, file: 'x' }), 1212, 'en-US'), 'Moving 128 of 1,212 files');
  assert.equal(doneLine(job(3), 5, 'en-US'), '2 of 5 files done');
  assert.equal(doneShare(job(3)), 2 / 5);
  assert.equal(doneShare(job(1)), 0);
  assert.equal(doneShare(null), 0);
  assert.equal(puttingBackTitle({ ...job(3), kind: 'undo' }, 5), 'Putting back 3 of 5 files');
});

test('each group counts its own files, by the file the run has come to', () => {
  const groups = moveGroups(ITEMS);
  const at = j => groupProgress(ITEMS, groups, j).map((p, i) => groupState(p, groups[i].items.length));
  assert.deepEqual(groups.map(g => g.items.length), [3, 2]);
  assert.deepEqual(at(null), ['Waiting', 'Waiting']);
  assert.deepEqual(at(job(1)), ['Waiting', '0 of 2 done']);
  assert.deepEqual(at(job(4)), ['2 of 3 done', '1 of 2 done']);
  assert.deepEqual(at(job(5)), ['2 of 3 done', '2 of 2 done']);
  // The run leaves out what can no longer move before it counts, so its count is no place in the plan
  assert.deepEqual(at(job(3, { total: 4, file: ITEMS[3].source })), ['2 of 3 done', '1 of 2 done']);
  assert.equal(itemOf(ITEMS, job(3, { file: 'a name written another way' })), ITEMS[2]);
});

test('the line under the title names the file and where it goes, and what Stop waits for', () => {
  assert.equal(nowMoving(job(1), ITEMS[0], 'Downloads\\Documents', false), 'Now moving a.pdf to Downloads\\Documents.');
  assert.equal(nowMoving(job(1), ITEMS[0], null, true), 'Finishing a.pdf, then stopping.');
  assert.equal(nowMoving(job(1), { ...ITEMS[0], unit: { family: 'x', role: 'leader', kind: 'live_photo' } }, null, true),
    'Finishing a.pdf and the files kept together with it, then stopping.');
  assert.equal(nowMoving(null, null, null, false), 'Large files can take a while. Nothing is replaced or deleted.');
});

test('looking says how many files it has come to, and nothing of a look that was stopped', () => {
  assert.equal(lookedLine(job(1204, { total: null }), 'en-US'), 'Looked at 1,204 files so far.');
  assert.equal(lookedLine(job(13, { total: 40 })), 'Compared 12 of 40 files so far.');
  for (const none of [null, job(0), job(5, { cancelled: true })]) assert.equal(lookedLine(none), null);
});

test('no time left and no percentage is ever shown, as nobody knows them', () => {
  const html = draw({ phase: 'moving', job: job(3), files: 5 });
  assert.doesNotMatch(html.replace(/style="[^"]*"/g, ''), /%|\bleft\b|second|minute/);
});

test('one square is as many files as keeps them at 320 or fewer, and the words say how many', () => {
  const of = total => { const { step, count } = squaresOf(0, total, false); return [step, count]; };
  assert.deepEqual([1, 212, 320, 321, 640, 641, 1601, 6400, 100_000, 5_000_000].map(of),
    [[1, 1], [1, 212], [1, 320], [2, 161], [2, 320], [5, 129], [10, 161], [20, 320], [500, 200], [20_000, 250]]);
  assert.equal(squareLine(1), 'One square is one file.');
  assert.equal(squareLine(2000, 'en-US'), 'One square is 2,000 files.');
  // A square is full only once all its files are done, and one holds the file on its way
  assert.deepEqual(squaresOf(0, 212, false), { step: 1, count: 212, full: 0, now: -1 });
  assert.deepEqual(squaresOf(127, 212, true), { step: 1, count: 212, full: 127, now: 127 });
  assert.deepEqual(squaresOf(999, 100_000, true), { step: 500, count: 200, full: 1, now: 1 });
  assert.deepEqual(squaresOf(401, 402, true), { step: 2, count: 201, full: 200, now: 200 }, 'the last one can be smaller');
  assert.deepEqual(squaresOf(402, 402, true), { step: 2, count: 201, full: 201, now: -1 });
  for (let total = 1; total < 3000; total++) assert.ok(squaresOf(0, total, true).count <= 320, String(total));
});

test('following a run of 100,000 files stays light', () => {
  const items = Array.from({ length: 100_000 }, (_, i) => item(`${i}.x`, i % 3 ? 'Images' : 'Documents'));
  const groups = moveGroups(items);
  const at = n => groupProgress(items, groups, job(n, { total: 100_000, file: items[n - 1].source })).map(p => p.done);
  assert.deepEqual(at(1), [0, 0]);
  const start = performance.now();
  // Every answer of the file service over more than five minutes
  for (let n = 1; n <= 100_000; n += 100) at(n);
  const took = performance.now() - start;
  assert.deepEqual(at(100_000), [66_666, 33_333]);
  assert.ok(took < 1000, `${Math.round(took)} ms for 1,000 answers`);
  const html = draw({ plan: { ...PLAN, items, total: items.length }, phase: 'moving', job: job(50_001, { total: 100_000, file: items[50_000].source }), files: 100_000 });
  assert.equal(html.split('data-state="done"').length - 1, 100);
  assert.equal(html.split('data-state="now"').length - 1, 1);
  assert.match(html, /One square is 500 files\./);
  assert.match(html, /aria-valuetext="50,000 of 100,000 files done"/);
});

test('while files move, Stop is the only button, and each folder has its line', () => {
  const html = draw({ phase: 'moving', job: job(4), files: 5 });
  assert.match(html, /<h2[^>]*>Moving 4 of 5 files<\/h2>/);
  assert.match(words(html), /Now moving b\.pdf to Downloads\\Documents\./);
  assert.match(html, /<span>b\.pdf<\/span>/, 'the name stands out');
  assert.match(html, /role="progressbar"[^>]*aria-label="Progress of the move"[^>]*aria-valuenow="60"[^>]*aria-valuetext="3 of 5 files done"/);
  assert.equal(html.split('role="progressbar"').length - 1, 1);
  assert.deepEqual(buttons(html), ['Stop']);
  assert.match(html, /<button data-first="true"[^>]*>.*Stop</, 'and it takes the focus');
  const stopping = draw({ phase: 'stopping', job: job(4), files: 5 });
  assert.match(stopping, /<h2[^>]*data-first="true"[^>]*>Stopping after the current file…<\/h2>/);
  assert.match(stopping, /<button[^>]*disabled=""[^>]*>.*Stopping…</);
  // After a reload the plan is gone, and the run is still followed
  const found = draw({ plan: null, phase: 'moving', job: job(4), files: 5 });
  assert.match(words(found), /Moving 4 of 5 files.*Now moving b\.pdf\./);
  assert.deepEqual(buttons(found), ['Stop']);
});

test('Stop names the job it means, also when it comes before the job, and never another one', async () => {
  const asked = [];
  const answers = [{ id: null, kind: null }, { id: 'look', kind: 'preview' }, { id: 'run', kind: 'organize' }];
  const service = {
    getJob: async () => answers.shift(),
    cancelJob: async id => { asked.push(id); return { cancelled: true }; },
  };
  assert.equal(await stopJob(service, 'organize', () => true, async () => {}), true);
  assert.deepEqual(asked, ['run']);
  // The run ended by itself
  let left = 2;
  const idle = { getJob: async () => ({ id: null, kind: null }), cancelJob: () => assert.fail('nothing to stop') };
  assert.equal(await stopJob(idle, 'organize', () => left-- > 0, async () => {}), false);
  await assert.rejects(stopJob({ getJob: async () => { throw new ApiError(0, 'gone'); } }, 'organize', () => true, async () => {}));
});

test('the receipt has the counts of the reply: moved, could not move, stopped and stayed', () => {
  const done = receiptOf(PLAN, result([0, 1, 2, 4], [], [{ file: 'b.pdf', error: 'in use by another program' }]), '2026-12-24T14:02:11');
  assert.deepEqual(done.groups.map(g => [g.categories[0], g.items.length]), [['images', 3], ['documents', 1]]);
  assert.equal(receiptTitle(done), 'Moved 4 files');
  assert.equal(receiptText(done, NOW, 'en-GB'), `Today at 14:02, from ${IN}. Nothing was replaced or deleted.`);
  assert.equal(receiptText({ ...done, folder: '' }, NOW, 'en-CA'), 'Today at 2:02 p.m. Nothing was replaced or deleted.');
  assert.deepEqual(done.missed.map(d => d.path), [ITEMS[3].source]);
  assert.equal(stayedLine(done.stay), '1 stayed where it was, as the plan said: 1 project folder.');

  const stopped = receiptOf(PLAN, result([0, 1], [late(2, 'changed'), late(3, 'stopped'), late(4, 'stopped')], [], true), '2026-12-24T14:02:11');
  assert.equal(receiptTitle(stopped), 'Stopped after 2 files');
  assert.equal(receiptText(stopped, NOW, 'en-GB'),
    `Today at 14:02, from ${IN}. 2 files moved before you pressed Stop. 2 did not move and are still in Downloads.`);
  assert.deepEqual(stopped.missed.map(d => d.cause), ['changed'], 'the ones it did not come to have no problem');
  // 2 moved, 2 not come to, 1 changed: every file of the plan is counted once
  assert.equal(stopped.moved + stopped.left + stopped.missed.length, ITEMS.length);

  assert.equal(receiptTitle(receiptOf(PLAN, result([], [0, 1, 2, 3, 4].map(i => late(i, 'stopped')), [], true), NOW)), 'Stopped before any file moved');
  assert.equal(receiptTitle(receiptOf(PLAN, result([]), NOW)), 'No file moved');
  assert.match(apartNotice(['film.mkv']).title, /^film\.mkv moved without/);
});

test('the receipt shows where files went, what could not move, and only what can be done', () => {
  const receipt = receiptOf(PLAN, result([0, 1, 2, 4], [], [{ file: 'b.pdf', error: 'in use by another program' }]), NOW);
  const html = draw({ phase: 'done', receipt, canUndo: true });
  assert.match(html, /1 file stayed where it was\..*b\.pdf is open in another program\. Close it, then tidy Downloads again\./);
  assert.deepEqual(buttons(html), ['Close', 'Show in folder', 'Open folder', 'Open folder', 'Undo all…', 'Save receipt…', 'Done']);
  assert.match(html, /<button data-first="true"[^>]*>Done</);
  // The notice comes before the folders
  assert.ok(html.indexOf('stayed where it was') < html.indexOf('Where they went'));
  // Several files are counted, and can be listed
  const many = receiptOf(PLAN, result([0], [late(1, 'gone'), late(2, 'changed')]), NOW);
  assert.ok(buttons(draw({ phase: 'done', receipt: many, canUndo: true })).includes('Show which'));
  // Nothing moved, so there is nothing to undo or to save
  const none = draw({ phase: 'done', receipt: receiptOf(PLAN, result([]), NOW), canUndo: false });
  assert.deepEqual(buttons(none), ['Close', 'Done']);
  assert.match(none, /Nothing moved, so there is nothing to undo\./);
  // A browser cannot open a folder
  assert.ok(buttons(draw({ phase: 'done', receipt, canUndo: true, onOpenFolder: null, onShow: null })).includes('Copy path'));
});

test('a plan that cannot run any more has no Move, and a busy file service keeps it', () => {
  const problem = (kind, title) => ({ kind, tone: 'warn', title, text: 'Text.', action: null, detail: '' });
  const old = draw({ phase: 'out-of-date', problem: problem('out-of-date', 'This plan is out of date.') });
  assert.match(old, /This plan is out of date\./);
  assert.deepEqual(buttons(old).slice(-2), ['Cancel', 'Review a new plan'], 'in the place of Move');
  assert.match(old, /Review a new plan to see what changed\./);
  assert.ok(!buttons(old).some(b => b.startsWith('Move')));
  const busy = draw({ phase: 'review', problem: problem('busy', 'FrostSweep is putting files back.') });
  assert.ok(buttons(busy).includes('Move 5 files'));
  const folder = draw({ phase: 'out-of-date', problem: problem('destination', 'A rule cannot send files there.') });
  assert.ok(buttons(folder).includes('Edit rules'));
});

test('after a reload, the record of the run tells how many files moved, and an older run is not taken for it', () => {
  const run = { id: 'new', started: '2026-12-24T14:02:11', folder: IN, count: 3 };
  const mark = { before: 'old', folder: IN };
  const done = receiptFromRecord(run, mark, 5, true);
  assert.equal(receiptTitle(done), 'Stopped after 3 files');
  assert.match(receiptText(done, NOW, 'en-GB'), /3 files moved before you pressed Stop\. 2 did not move and are still in Downloads\.$/);
  assert.match(receiptText(receiptFromRecord(run, mark, 5, false), NOW, 'en-GB'), /2 files did not move\. Nothing was replaced or deleted\.$/);
  assert.equal(receiptTitle(receiptFromRecord(run, mark, 3, true)), 'Moved 3 files', 'Stop came too late');
  // No file moved, so the latest run is still the one before
  assert.equal(receiptTitle(receiptFromRecord({ ...run, id: 'old' }, mark, 5, false)), 'No file moved');
  // Another window started it: no number is made up
  const other = receiptFromRecord(run, null, 5, false);
  assert.equal(receiptTitle(other), 'FrostSweep has finished moving files');
  assert.doesNotMatch(receiptText(other), /\d/);
});

test('the receipt offers Undo for its own run only, never for an older one', () => {
  const mark = { before: 'old', folder: IN };
  const latest = id => ({ id, started: '2026-12-24T14:02:11', folder: IN, count: 3 });
  const receipt = moved => receiptOf(PLAN, result(moved), NOW);
  assert.equal(undoIdOf(receipt([0, 1, 2]), mark, latest('new')), 'new');
  // Nothing moved, so the latest run that can be undone is the one before
  assert.equal(undoIdOf(receipt([]), mark, latest('old')), null);
  assert.equal(undoIdOf(receipt([]), { ...mark, before: null }, latest('old')), null, 'the page did not know the older run');
  assert.equal(undoIdOf(receipt([0]), mark, latest('old')), null);
  assert.equal(undoIdOf(receipt([0]), mark, undefined), null);
  // Loaded again meanwhile: the same, and without its mark the page cannot tell whose run it is
  assert.equal(undoIdOf(receiptFromRecord(latest('new'), mark, 5, false), mark, latest('new')), 'new');
  assert.equal(undoIdOf(receiptFromRecord(latest('old'), mark, 5, false), mark, latest('old')), null);
  assert.equal(undoIdOf(receiptFromRecord(latest('new'), null, 5, false), null, latest('new')), null);
  const html = draw({ phase: 'done', receipt: receipt([]), canUndo: false, putBack: 0 });
  assert.match(html, /Nothing moved, so there is nothing to undo\./);
  assert.doesNotMatch(html, /Undo all|Put back|back where/);
});

test('the mark of a run is kept for the window, and anything else is not read as one', () => {
  const store = new Map();
  globalThis.window = { sessionStorage: { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: k => store.delete(k) } };
  try {
    assert.equal(readRunMark(), null);
    saveRunMark({ before: null, folder: IN });
    assert.deepEqual(readRunMark(), { before: null, folder: IN });
    for (const bad of ['{', '7', '{"before":1,"folder":"x"}', '{"before":"a"}']) {
      store.set('frostsweep-run', bad);
      assert.equal(readRunMark(), null, bad);
    }
    saveRunMark(null);
    assert.equal(store.size, 0);
  } finally {
    delete globalThis.window;
  }
  assert.equal(readRunMark(), null, 'without storage');
});

test('the Activity log is gone, and nothing on the page still writes to one', () => {
  const src = new URL('../src/', import.meta.url);
  assert.equal(existsSync(new URL('components/ActivityLog.tsx', src)), false);
  for (const file of ['App.tsx', 'views/TidyView.tsx']) {
    assert.doesNotMatch(readFileSync(new URL(file, src), 'utf8'), /ActivityLog|addLog|setLog/, file);
  }
});

test('nothing closes the dialog while files move, and a held Enter presses nothing', () => {
  const dialog = readFileSync(new URL('../src/components/PlanDialog.tsx', import.meta.url), 'utf8');
  assert.match(dialog, /if \(e\.key === 'Enter' && e\.repeat\) \{ e\.preventDefault\(\); return; \}/);
  assert.match(dialog, /if \(e\.key === 'Escape' && running\) \{ e\.preventDefault\(\); close\(\); return; \}/);
  assert.match(dialog, /if \(!running\) \{ p\.onCancel\(\); return; \}/);
});
