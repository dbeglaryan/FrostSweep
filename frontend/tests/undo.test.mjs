// Run with: npm test
// Undo and the last run: the question, the files that go back, what came of it, and the card on Tidy.
// Vite reads the components and React writes them as text, so this needs no browser.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';
import { ApiError } from '../src/api/client.ts';
import { describeError } from '../src/lib/errors.ts';
import {
  changedFolder, lastRunLine, putBackLine, puttingBackTitle, readRunMark, readUndoMark, saveUndoMark, undoAsked, undoEnded,
  undoFromRecord, undoRefused, undoReport, undoStarted,
} from '../src/lib/run.ts';

let vite;
const parts = {};
before(async () => {
  vite = await createServer({
    root: fileURLToPath(new URL('..', import.meta.url)), appType: 'custom', logLevel: 'error',
    // A cache of its own: the test files run at the same time, and would replace each other's
    cacheDir: 'node_modules/.vite/test-undo',
    server: { middlewareMode: true, hmr: false, ws: false, watch: null }, optimizeDeps: { noDiscovery: true },
  });
  for (const [name, path] of Object.entries({
    UndoDialog: 'components/UndoDialog', LastRunCard: 'components/tidy/LastRunCard',
    PromiseStrip: 'components/PromiseStrip',
  })) parts[name] = (await vite.ssrLoadModule(`/src/${path}.tsx`)).default;
});
after(() => vite?.close());

const IN = 'C:\\Users\\you\\Downloads';
const RUN = { id: 'r1', started: '2026-12-24T14:02:11', folder: IN, count: 40 };
const JOB = { running: true, id: 'j', kind: 'undo', current: 13, total: 40, file: `${IN}\\invoice.pdf`, cancelled: false };
const draw = (name, props) => renderToStaticMarkup(createElement(parts[name], props));
const dialog = over => draw('UndoDialog', {
  phase: 'ask', run: RUN, files: 40, job: null, problem: null, report: null, changed: over?.report?.changed ?? false, more: 0, platform: 'win32',
  onShow: () => {}, onCopyPath: () => {}, onPutBack() {}, onCancel() {}, onStop() {}, onDone() {}, onOpenHistory() {}, ...over,
});
const words = html => html.replace(/<[^>]*>/g, '');
const text = html => html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
const buttons = html => [...html.matchAll(/<button[^>]*>(.*?)<\/button>/g)].map(m => text(m[1]));
const reply = over => ({ success: 3, failed: 0, errors: [], conflicts: [], remaining: 0, stopped: false, ...over });
const report = over => undoReport(reply(over), IN, 'en-US');
const kept = name => ({ original_path: `${IN}\\${name}.pdf`, restored_as: `${IN}\\${name} (restored).pdf` });

test('Undo asks first, with the safe button in focus and one that is not red', () => {
  const html = dialog();
  assert.match(html, /role="alertdialog"/);
  assert.match(html, /Put 40 files back\?/);
  assert.ok(text(html).includes(`They go back to where they were in ${IN}. If a newer file now has the same name, FrostSweep keeps both.`));
  assert.deepEqual(buttons(html), ['Close', 'Cancel', 'Put back 40 files']);
  assert.match(html, /<button data-first="true"[^>]*>Cancel</);
  assert.match(html, /class="fr-button fr-button-main">Put back 40 files/);
  assert.doesNotMatch(html, /fr-button-risk/);
  assert.match(text(dialog({ run: { ...RUN, count: 1 } })), /Put 1 file back\? .*It goes back to where it was in /);
});

test('while files go back, Stop is the only button, and the counts are those of the file service', () => {
  const html = dialog({ phase: 'back', job: JOB });
  assert.match(html, /<h2[^>]*>Putting back 13 of 40 files<\/h2>/);
  assert.match(words(html), /Now putting back invoice\.pdf\./);
  assert.match(html, /role="progressbar"[^>]*aria-label="Progress of putting back"[^>]*aria-valuetext="12 of 40 files done"/);
  assert.match(html, /Do not move these files by hand until it has finished\./);
  assert.deepEqual(buttons(html), ['Stop']);
  assert.match(html, /<button data-first="true"[^>]*>.*Stop</);
  assert.doesNotMatch(html, /alertdialog/);
  const stopping = dialog({ phase: 'stopping', job: JOB });
  assert.match(stopping, /<h2[^>]*data-first="true"[^>]*>Stopping after the current file…<\/h2>/);
  assert.match(words(stopping), /Finishing invoice\.pdf, then stopping\./);
  assert.match(stopping, /<button[^>]*disabled=""[^>]*>.*Stopping…</);
  // The page was loaded again, and another window started it
  assert.match(dialog({ phase: 'back', run: null, files: null }), /Putting files back/);
  assert.equal(puttingBackTitle(null, null), 'Putting files back');
});

test('when all are back, the dialog says where, and that the folder is looked through again', () => {
  const done = report();
  assert.deepEqual([done.title, done.text, done.all, done.changed], ['Put back 3 files', `All 3 files are back where they were in ${IN}.`, true, true]);
  assert.equal(report({ success: 1 }).text, `1 file is back where it was in ${IN}.`);
  assert.equal(report({ success: 2 }).text, `Both files are back where they were in ${IN}.`);
  const html = dialog({ phase: 'done', report: done });
  assert.match(html, /Downloads has changed, so FrostSweep looks through it again\./);
  assert.deepEqual(buttons(html), ['Close', 'Done']);
  assert.match(html, /<button data-first="true"[^>]*>Done</);
  assert.doesNotMatch(html, /class="fr-notice/);
  // Nothing went back, so nothing is looked through
  const none = report({ success: 0, errors: ['Nothing to undo'] });
  assert.deepEqual([none.title, none.changed, none.notBack], ['There is nothing to put back', false, []]);
  assert.doesNotMatch(dialog({ phase: 'done', report: none }), /looks through it again/);
});

test('a newer file is kept, and the dialog names the one put back as the file service does', () => {
  const one = report({ conflicts: [kept('report')] });
  assert.equal(one.kept.title, '1 newer file was kept.');
  assert.equal(one.kept.text, 'A newer report.pdf was already in Downloads, so the one put back is called report (restored).pdf.');
  assert.equal(one.kept.path, `${IN}\\report (restored).pdf`);
  const html = dialog({ phase: 'done', report: one });
  assert.match(html, /aria-label="Show in folder: report \(restored\)\.pdf"/);
  assert.ok(buttons(dialog({ phase: 'done', report: one, onShow: null })).includes('Copy path'), 'a browser cannot show a folder');
  const two = report({ conflicts: [kept('a'), kept('b')] });
  assert.equal(two.kept.title, '2 newer files were kept.');
  assert.deepEqual(two.kept.list, [`${IN}\\a.pdf is now called a (restored).pdf.`, `${IN}\\b.pdf is now called b (restored).pdf.`]);
  assert.ok(buttons(dialog({ phase: 'done', report: two })).includes('Show which'));
});

test('after Stop the dialog says how many are still to go back, and offers to go on', () => {
  const stopped = report({ success: 12, stopped: true, remaining: 28 });
  assert.deepEqual([stopped.title, stopped.text, stopped.all], [
    'Stopped after 12 files', `12 files are back where they were in ${IN}. 28 files are still to go back.`, false,
  ]);
  const html = dialog({ phase: 'done', report: stopped, more: 28 });
  assert.deepEqual(buttons(html), ['Close', 'Put back 28 files', 'Done']);
  assert.match(html, /<button data-first="true"[^>]*>Done</);
  const none = report({ success: 0, stopped: true, remaining: 1 });
  assert.deepEqual([none.title, none.text], ['Stopped before any file went back', '1 file is still to go back.']);
});

test('files that could not go back are named with why, and can be tried again only when they still can', () => {
  const failed = report({ failed: 1, errors: ['c.pdf: in use by another program'], remaining: 1 });
  assert.deepEqual([failed.title, failed.text], ['Put back 3 files', `3 files are back where they were in ${IN}.`]);
  const html = dialog({ phase: 'done', report: failed, more: 1 });
  assert.match(text(html), /1 file could not be put back\. c\.pdf is open in another program\. Close it, then press Put back again\./);
  assert.ok(buttons(html).includes('Put back 1 file'));
  const gone = dialog({ phase: 'done', report: report({ failed: 1, errors: ['c.pdf no longer exists'] }) });
  assert.match(text(gone), /c\.pdf is no longer where FrostSweep moved it, so it cannot be put back\./);
  assert.deepEqual(buttons(gone), ['Close', 'Done']);
  const two = report({ failed: 2, errors: ['c.pdf: in use by another program', 'd.pdf no longer exists'], remaining: 1 });
  assert.ok(buttons(dialog({ phase: 'done', report: two, more: 1 })).includes('Show which'));
});

test('files that went back with any press have the folder looked through, whichever way the dialog closes', () => {
  const asked = undoAsked(RUN);
  assert.equal(changedFolder(asked), null, 'Cancel at once changes nothing');
  assert.equal(changedFolder(null), null);
  const some = undoEnded(undoStarted(asked, RUN), report({ success: 37, failed: 3, errors: [], remaining: 3 }));
  assert.equal(changedFolder(some), IN);
  // The second press puts none back, or does not start: the files of the first one are still back
  const again = undoStarted(some, { ...RUN, count: 3 });
  assert.deepEqual([again.phase, again.files, again.report], ['back', 3, null]);
  const none = undoEnded(again, report({ success: 0, failed: 3, errors: [], remaining: 3 }));
  assert.equal(none.report.changed, false);
  assert.equal(changedFolder(none), IN);
  const busy = undoRefused(again, describeError(new ApiError(409, 'FrostSweep is looking for copies.', 'busy'), { doing: 'undo', folder: IN }));
  assert.deepEqual([busy.phase, changedFolder(busy)], ['ask', IN]);
  for (const state of [none, busy]) assert.match(dialog(state), /Downloads has changed, so FrostSweep looks through it again\./);
  // Only the first press failed, so nothing changed
  assert.equal(changedFolder(undoRefused(undoStarted(asked, RUN), busy.problem)), null);
  assert.doesNotMatch(dialog(asked), /looks through it again/);
  // A question about the next run starts anew
  assert.equal(undoAsked(RUN).changed, false);
});

test('an Undo that did not start says why in the dialog, and names what really runs', () => {
  const refused = (status, message, code) => dialog({ problem: describeError(new ApiError(status, message, code), { doing: 'undo', folder: IN }) });
  for (const doing of ['is already moving files', 'is putting files back', 'is looking for copies']) {
    const busy = refused(409, `FrostSweep ${doing}. Wait until it is finished.`, 'busy');
    assert.ok(text(busy).includes(`FrostSweep ${doing}. Try again when it has finished.`), doing);
    assert.ok(buttons(busy).includes('Put back 40 files'), 'the question stays open');
  }
  // A question about a run whose record another window cleared can no longer be answered
  const missing = refused(404, 'This run is not in the history.', 'run_missing');
  assert.deepEqual(buttons(missing), ['Close', 'Cancel', 'Open History']);
  assert.match(missing, /This run is no longer in History\./);
});

test('after a reload, the record says what is left of the same run, and never of another one', () => {
  const mark = { id: 'r1', folder: IN };
  const left = undoFromRecord(mark, { ...RUN, count: 28 });
  assert.deepEqual([left.text, left.left, left.changed], ['28 files are still to go back.', 28, true]);
  // The run before it is now the latest one: its files were not part of this Undo
  assert.deepEqual([undoFromRecord(mark, { ...RUN, id: 'r0' }).left, undoFromRecord(mark, null).left], [0, 0]);
  assert.doesNotMatch(undoFromRecord(mark, undefined).text, /\d|No file/, 'the file service could not say');
  const other = undoFromRecord(null, { ...RUN, count: 28 });
  assert.deepEqual([other.left, other.changed], [0, false]);
  assert.match(other.text, /Another window/);
});

test('the mark of an Undo is kept apart from that of a run', () => {
  const store = new Map();
  globalThis.window = { sessionStorage: { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: k => store.delete(k) } };
  try {
    assert.equal(readUndoMark(), null);
    saveUndoMark({ id: 'r1', folder: IN });
    assert.deepEqual(readUndoMark(), { id: 'r1', folder: IN });
    assert.equal(readRunMark(), null);
    store.set('frostsweep-undo', '{"id":1,"folder":"x"}');
    assert.equal(readUndoMark(), null);
    saveUndoMark(null);
    assert.equal(store.size, 0);
  } finally {
    delete globalThis.window;
  }
  assert.equal(readUndoMark(), null, 'without storage');
});

test('the last-run card says what moved, what did not and what is back, and opens the receipt it has', () => {
  const missed = cause => ({ name: 'x', path: 'x', cause, drive: null, detail: '' });
  const receipt = { groups: [{}, {}, {}], left: 2, missed: [missed('open'), missed('gone')] };
  assert.equal(lastRunLine(RUN, { receipt, moved: 40, back: 0 }), 'Moved 40 files from Downloads into 3 folders. 3 files did not move.');
  assert.equal(lastRunLine(RUN, { receipt: { ...receipt, left: 0, missed: [] }, moved: 40, back: 0 }), 'Moved 40 files from Downloads into 3 folders.');
  assert.equal(lastRunLine({ ...RUN, count: 28 }, { receipt: null, moved: 40, back: 12 }),
    'Moved 40 files from Downloads. 12 are back, and 28 can still go back.');
  // After a restart the record says how many moved in all, and how many did not
  assert.equal(lastRunLine({ ...RUN, count: 28, stayed: 1 }, { receipt: null, moved: 40, back: 12 }),
    'Moved 40 files from Downloads. 1 file did not move. 12 are back, and 28 can still go back.');
  // Stop is named, from the receipt of this window and from the record
  const halted = 'Moved 40 files from Downloads. You stopped the run, and 3,229 files did not move.';
  assert.equal(lastRunLine(RUN, { receipt: { stopped: true, groups: null, left: 3229, missed: [] }, moved: 40, back: 0 }, 'en-US'), halted);
  assert.equal(lastRunLine({ ...RUN, stayed: 3229, not_reached: 3228 }, { receipt: null, moved: 40, back: 0 }, 'en-US'), halted);
  // A file service that does not say knows only the files that can still go back
  const unknown = { receipt: null, moved: null, back: 0 };
  assert.equal(lastRunLine({ ...RUN, count: 2 }, unknown), '2 files moved from Downloads can go back.');
  assert.equal(lastRunLine({ ...RUN, count: 1 }, { ...unknown, back: 1 }), '1 file moved from Downloads can go back.');
  assert.equal(putBackLine(0), '');
  assert.equal(putBackLine(12), '12 of them are back where they were.');
  const card = last => buttons(draw('LastRunCard', { run: RUN, last, locked: false, onUndo() {}, onSeeMoved() {} }));
  assert.deepEqual(card({ receipt, moved: 40, back: 0 }), ['Undo all…', 'See what moved']);
  assert.deepEqual(card({ receipt, moved: 40, back: 12 }), ['Put back the rest…', 'See what moved']);
  // After a restart the receipt comes from the record of the run
  assert.deepEqual(card({ receipt: null, moved: 40, back: 0 }), ['Undo all…', 'See what moved']);
});

test('the strip waits for a request', () => {
  const strip = locked => draw('PromiseStrip', { strip: { kind: 'last-run', long: 'l', short: 's', button: 'Undo all…' }, locked, onUndo() {} });
  assert.match(strip(true), /disabled=""[^>]*>Undo all…/);
  assert.doesNotMatch(strip(false), /disabled=""/);
});
