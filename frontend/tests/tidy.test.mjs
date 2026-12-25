// Run with: npm test
// The Tidy page: which plan is shown and when a new one
// is asked for, the folders it offers, the Options line, and the summary, which always adds up.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ApiError, makePlan } from '../src/api/client.ts';
import * as api from '../src/api/client.ts';
import { rulesChanged } from '../src/lib/errors.ts';
import { DEFAULT_OPTIONS, filterCount, leftOutLine, moveUnknownFor, optionsLine, OTHER_RULE } from '../src/lib/filters.ts';
import {
  addRecent, firstChoice, isInside, pathLine, readRecent, recentChoices, RECENT_LIMIT, samePath, saveRecent, syncedBy,
  welcomeChoices,
} from '../src/lib/folders.ts';
import { planCounts, planTitle } from '../src/lib/plan.ts';
import {
  askForPlan, choiceKey, countsKey, endPlanning, failureOf, needsPlan, planReducer, readyPlan, START, tidiedBy, waitingFor,
} from '../src/lib/planQueue.ts';
import { keyLabel } from '../src/lib/shell.ts';
import {
  answerAndRest, destinations, destinationText, folderSize, itemsLine, lookingThrough, nothingLine, shareOfAll, summaryState, tidiedWords,
} from '../src/lib/summary.ts';

const SRC = join(dirname(fileURLToPath(import.meta.url)), '..', 'src');

const choice = (over = {}) => ({
  folder: 'C:\\in', recursive: true, filters: {}, moveUnknown: false, round: 1, ...over,
});
const plan = (plan_id, items = [], skipped = [], filtered_out = 0) => ({
  plan_id, folder: 'C:\\in', total: items.length + skipped.length, total_size_bytes: 0, filtered_out, items, skipped,
  left_alone: { counts: {}, items: [], total: 0 },
});
const item = (category, target, size = 1) => ({ source: 's', target, category, size, renamed: false });
const stays = (code, reason = 'Kept') => ({ source: 's', reason, match: null, code });
const sent = (s, c) => planReducer(s, { type: 'sent', key: choiceKey(c) });
// What usePlan does with an answer: it gives the key of the choice on screen when the answer came.
const answered = (s, c, p, onScreen, ticked = ['image']) => planReducer(s, {
  type: 'planned', key: choiceKey(c), choice: c, plan: p, wanted: choiceKey(onScreen), counts: 'same', ticked,
});

test('a plan made for an older choice is never shown, and never offered for review', () => {
  const a = choice();
  const b = choice({ recursive: false });
  let s = sent(START, a);
  // One request at a time: the new choice waits for the answer on its way.
  assert.equal(needsPlan(s, choiceKey(b), b), false);
  // The person turned off "Include subfolders" before the answer came.
  s = answered(s, a, plan('p1'), b);
  assert.equal(s.shown, null);
  assert.equal(readyPlan(s, choiceKey(a)), null);
  assert.equal(readyPlan(s, choiceKey(b)), null);
  // The file service now holds p1 as its newest plan all the same.
  assert.equal(s.latest, 'p1');
  assert.equal(needsPlan(s, choiceKey(b), b), true);
  s = answered(sent(s, b), b, plan('p2'), b);
  assert.equal(readyPlan(s, choiceKey(b)).plan_id, 'p2');
  assert.equal(needsPlan(s, choiceKey(b), b), false);
});

test('a plan can be reviewed only while it is the newest the file service holds', () => {
  const a = choice();
  const b = choice({ moveUnknown: true });
  let s = answered(sent(START, a), a, plan('p1'), a);
  assert.equal(readyPlan(s, choiceKey(a)).plan_id, 'p1');
  // A late answer for another choice took its place in the file service.
  s = answered(s, b, plan('p2'), a);
  assert.equal(readyPlan(s, choiceKey(a)), null);
  assert.equal(needsPlan(s, choiceKey(a), a), true);
  // While it is made again, the summary on screen stays.
  assert.equal(waitingFor(s, choiceKey(a), a), 'update');
  // A run used the plan, or the rules were saved: the file service holds none.
  s = planReducer(answered(s, a, plan('p3'), a), { type: 'used' });
  assert.equal(readyPlan(s, choiceKey(a)), null);
  assert.equal(needsPlan(s, choiceKey(a), a), true);
  // While a request is on its way, nothing can be reviewed.
  s = answered(sent(s, a), a, plan('p4'), a);
  assert.equal(readyPlan(sent(s, b), choiceKey(a)), null);
});

test('choosing a folder waits as a look, changing an option as an update', () => {
  const a = choice();
  assert.equal(waitingFor(START, choiceKey(a), a), 'look');
  const s = answered(START, a, plan('p1'), a);
  assert.equal(waitingFor(s, choiceKey(a), a), null);
  const fewer = choice({ recursive: false });
  assert.equal(waitingFor(s, choiceKey(fewer), fewer), 'update');
  // Look through again, and another folder, are looks.
  const again = choice({ round: 2 });
  assert.equal(waitingFor(s, choiceKey(again), again), 'look');
  const other = choice({ folder: 'C:\\other', round: 3 });
  assert.equal(waitingFor(s, choiceKey(other), other), 'look');
  // No folder, or filters that leave nothing to move: nothing is asked or waited for.
  assert.equal(waitingFor(s, null, a), null);
  assert.equal(needsPlan(START, null, a), false);
});

test('a plan that could not be made is asked again only once the choice changes', () => {
  const a = choice();
  const k = choiceKey(a);
  const err = new Error('refused');
  let s = planReducer(sent(START, a), { type: 'failed', key: k, wanted: k, again: false, error: err });
  assert.deepEqual(failureOf(s, k), { key: k, error: err });
  assert.equal(needsPlan(s, k, a), false);
  assert.equal(waitingFor(s, k, a), null);
  const b = choice({ recursive: false });
  assert.equal(failureOf(s, choiceKey(b)), null);
  assert.equal(needsPlan(s, choiceKey(b), b), true);
  // A plan for the choice on screen clears the problem.
  s = answered(s, a, plan('p1'), a);
  assert.equal(failureOf(s, k), null);
  // The rules changed meanwhile, or the file service did not answer: asked again, nothing is kept.
  s = planReducer(sent(START, a), { type: 'failed', key: k, wanted: k, again: true, error: err });
  assert.equal(failureOf(s, k), null);
  assert.equal(needsPlan(s, k, a), true);
  // The problem of an older choice is not the problem of the choice on screen.
  s = planReducer(sent(START, a), { type: 'failed', key: k, wanted: choiceKey(b), again: false, error: err });
  assert.equal(s.failed, null);
  assert.equal(s.sent, null);
});

test('after a run the summary says that the folder was tidied, or after Stop that files are left', () => {
  const at = 'today at 6:36 PM';
  assert.deepEqual(tidiedWords('Downloads', { when: at, left: 0 }), {
    small: 'Downloads was tidied today at 6:36 PM.', title: 'Look through it again to see if anything new needs sorting.',
  });
  assert.deepEqual(tidiedWords('Downloads', { when: at, left: 3229 }, 'en-US'), {
    small: 'You stopped tidying Downloads today at 6:36 PM.', title: 'Look through it again to go on with the 3,229 files that are left.',
  });
  assert.equal(tidiedWords('Downloads', { when: at, left: null }).title, 'Look through it again to go on.', 'after a restart');
  assert.match(tidiedWords('Downloads', { when: at, left: 1 }).title, /the file that is left\.$/);
  // One full stop, also after a time that ends with one
  assert.equal(tidiedWords('Messy', { when: 'today at 5:28 p.m.', left: 0 }).small, 'Messy was tidied today at 5:28 p.m.');
});

test('a folder just tidied stays tidied until it is looked through again or an option changes', () => {
  const a = choice();
  let s = answered(START, a, plan('p1', [item('image', 'C:\\in\\Image\\a.jpg')]), a);
  s = planReducer(s, { type: 'tidied', folder: a.folder, round: a.round, when: 'today at 10:04', left: 0 });
  assert.deepEqual(tidiedBy(s, a), { when: 'today at 10:04', left: 0 });
  // Nothing is asked, and the plan that moved is gone.
  assert.equal(needsPlan(s, choiceKey(a), a), false);
  assert.equal(readyPlan(s, choiceKey(a)), null);
  assert.equal(waitingFor(s, choiceKey(a), a), null);
  const again = choice({ round: 2 });
  assert.equal(tidiedBy(s, again), null);
  assert.equal(needsPlan(s, choiceKey(again), again), true);
  s = planReducer(s, { type: 'untidied' });
  assert.equal(tidiedBy(s, a), null);
  assert.equal(needsPlan(s, choiceKey(a), a), true);
  assert.equal(planReducer(START, { type: 'untidied' }), START);
});

test('each rule keeps the count of the last plan it was in, while the rest of the choice is the same', () => {
  const a = choice();
  const three = plan('p1', [
    item('image', 'C:\\o\\Image\\a.jpg'), item('image', 'C:\\o\\Image\\b.jpg'), item('documents', 'C:\\o\\PDF\\c.pdf'),
  ]);
  const counted = (s, c, p, counts, ticked) =>
    planReducer(s, { type: 'planned', key: choiceKey(c), choice: c, plan: p, wanted: choiceKey(c), counts, ticked });
  let s = counted(START, a, three, 'same', ['image', 'documents', 'music']);
  assert.deepEqual(s.counts, { key: 'same', byRule: { image: 2, documents: 1, music: 0 } });
  // Image is no longer ticked, so it is in no plan: it keeps its count.
  const b = choice({ filters: { leave_categories: ['image'] } });
  s = counted(s, b, plan('p2', [item('documents', 'C:\\o\\PDF\\c.pdf')]), 'same', ['documents', 'music']);
  assert.deepEqual(s.counts.byRule, { image: 2, documents: 1, music: 0 });
  // Anything else changed: the counts start again.
  s = counted(s, b, plan('p3', [item('documents', 'C:\\o\\PDF\\c.pdf')]), 'other', ['documents']);
  assert.deepEqual(s.counts, { key: 'other', byRule: { documents: 1 } });
});

test('the same choice written another way asks for no new plan', () => {
  const k = f => choiceKey(choice({ filters: f }));
  assert.equal(k({}), k({ min_size_mb: null, after_date: '', ext_blacklist: [] }));
  assert.equal(k({ ext_blacklist: ['.b', '.a', '.a'] }), k({ ext_blacklist: ['.a', '.b'] }));
  // Which rules are not ticked is part of the choice, and their order is not.
  assert.notEqual(k({ leave_categories: ['image'] }), k({}));
  assert.equal(k({ leave_categories: [] }), k({}));
  assert.equal(k({ leave_categories: ['video', 'image'] }), k({ leave_categories: ['image', 'video'] }));
  // An empty list of allowed types lets nothing through, so it is not the same as no list.
  assert.notEqual(k({ ext_whitelist: [] }), k({}));
  assert.notEqual(k({}), choiceKey(choice({ moveUnknown: true })));
  assert.notEqual(k({}), choiceKey(choice({ round: 2 })));
  // The counts do not depend on the round or on which rules are ticked, but on the rest.
  const base = { folder: 'C:\\in', recursive: true, moveUnknown: false };
  assert.equal(countsKey(base, {}, 'r1'), countsKey({ ...base }, { max_size_mb: null }, 'r1'));
  assert.notEqual(countsKey(base, {}, 'r1'), countsKey(base, {}, 'r2'));
  assert.notEqual(countsKey(base, {}, 'r1'), countsKey(base, { min_size_mb: 1 }, 'r1'));
  assert.notEqual(countsKey(base, {}, 'r1'), countsKey({ ...base, recursive: false }, {}, 'r1'));
});

test('a plan made while the rules changed is made again, without a notice', () => {
  assert.ok(rulesChanged(new ApiError(409, 'anything', 'categories_changed')));
  assert.ok(rulesChanged(new ApiError(409, 'The categories changed while the plan was being made. Review a new plan.')));
  assert.ok(!rulesChanged(new ApiError(409, 'This plan is out of date. Review a new plan.', 'plan_out_of_date')));
  assert.ok(!rulesChanged(new ApiError(400, 'anything', 'categories_changed')));
  assert.ok(!rulesChanged(new Error('The categories changed while the plan was being made')));
});

test('files that fit no rule stay where they are unless the person picks otherwise, also in one folder', async () => {
  assert.deepEqual(DEFAULT_OPTIONS, { recursive: true, filters: {}, leftOut: [], moveUnknown: false });
  const every = ['image', 'documents', OTHER_RULE];
  // No other option makes them move: not a run on one folder, not a choice of file types.
  for (const recursive of [true, false]) {
    assert.equal(moveUnknownFor({ ...DEFAULT_OPTIONS, recursive }, every), false, `subfolders ${recursive}`);
    assert.equal(moveUnknownFor({ ...DEFAULT_OPTIONS, recursive, leftOut: ['image'] }, ['documents', OTHER_RULE]), false);
    // Picked, they go with the Other Files rule, so they stay while that rule is not ticked.
    const picked = { ...DEFAULT_OPTIONS, recursive, moveUnknown: true };
    assert.equal(moveUnknownFor(picked, every), true, `picked, subfolders ${recursive}`);
    assert.equal(moveUnknownFor({ ...picked, leftOut: [OTHER_RULE] }, ['image', 'documents']), false);
  }
  // Left out, move_unknown would let the file service move them in a run on one folder, so it is
  // always sent.
  const calls = [];
  const saved = { window: globalThis.window, fetch: globalThis.fetch };
  globalThis.window = {};
  globalThis.fetch = async (url, opts) => {
    calls.push({ url, opts });
    return { ok: true, json: async () => ({ plan_id: 'p1' }) };
  };
  try {
    await makePlan('C:\\in', false, {}, false);
    await makePlan('C:\\in', false, { leave_categories: ['image'] }, false);
  } finally {
    globalThis.window = saved.window;
    globalThis.fetch = saved.fetch;
  }
  assert.equal(calls.length, 2);
  // The rules that are not ticked go with the filters, so the file service leaves their files.
  assert.deepEqual(JSON.parse(calls[1].opts.body).filters, { leave_categories: ['image'] });
  assert.match(calls[0].url, /\/api\/preview$/);
  assert.equal(calls[0].opts.method, 'POST');
  // A taken name is no option: an exact copy of a file already there stays where it
  // is, and a different file moves and gets a number. "Rename" would move the copy too.
  assert.deepEqual(JSON.parse(calls[0].opts.body), {
    folder: 'C:\\in', recursive: false, filters: {}, dup_strategy: 'Skip duplicates', move_unknown: false,
  });
});

test('only an answer for the choice on screen reaches the page, however late it comes', async () => {
  const a = choice();
  const b = choice({ recursive: false });
  const heard = [];
  let state = START;
  let screen = choiceKey(a);
  const to = {
    wanted: () => screen,
    dispatch: action => { state = planReducer(state, action); },
    onPlan: (p, c, mode) => heard.push(['plan', p.plan_id, mode]),
    onProblem: err => heard.push(['problem', err.message]),
  };
  const request = (c, mode = 'look') => ({ key: choiceKey(c), choice: c, counts: 'same', ticked: ['image'], mode });
  const answer = p => async () => p;
  const refuse = err => async () => { throw err; };

  // The person turned off "Include subfolders" while the plan was being made. Its answer is filed
  // as the file service's newest, but never shown, and the page hears nothing of it, so it cannot
  // open the plan dialog or move the focus.
  let give;
  const asked = askForPlan(request(a), () => new Promise(resolve => { give = resolve; }), to);
  assert.equal(state.sent, choiceKey(a));
  screen = choiceKey(b);
  give(plan('p1'));
  await asked;
  assert.deepEqual(heard, []);
  assert.equal(state.shown, null);
  assert.equal(state.latest, 'p1');
  await askForPlan(request(a, 'update'), answer(plan('p2')), to);
  assert.deepEqual(heard, []);
  // The answer for the choice on screen is shown and passed on, with how it was asked.
  await askForPlan(request(b, 'update'), answer(plan('p3')), to);
  assert.deepEqual(heard, [['plan', 'p3', 'update']]);
  assert.equal(readyPlan(state, choiceKey(b)).plan_id, 'p3');

  // A problem reaches the page only for the choice on screen, and never for rules saved meanwhile:
  // the plan is then simply made again.
  heard.length = 0;
  const refused = new ApiError(400, 'Choose a folder');
  await askForPlan(request(a), refuse(refused), to);
  assert.deepEqual(heard, []);
  await askForPlan(request(b), refuse(new ApiError(409, 'anything', 'categories_changed')), to);
  assert.deepEqual(heard, []);
  assert.equal(failureOf(state, choiceKey(b)), null);
  // The plan made way for an Undo, or a Stop meant for an older one: it is made again too.
  await askForPlan(request(b), refuse(new ApiError(409, 'anything', 'stopped')), to);
  assert.deepEqual(heard, []);
  assert.equal(failureOf(state, choiceKey(b)), null);
  // A file service that does not answer is told, but not kept: the plan is asked again once it answers.
  await askForPlan(request(b), refuse(new ApiError(0, 'Failed to fetch')), to);
  assert.deepEqual(heard, [['problem', 'Failed to fetch']]);
  assert.equal(failureOf(state, choiceKey(b)), null);
  await askForPlan(request(b), refuse(refused), to);
  assert.deepEqual(heard.at(-1), ['problem', 'Choose a folder']);
  assert.equal(failureOf(state, choiceKey(b)).error, refused);
});

test('Stop ends the plan being made, and no other job', async () => {
  const stopped = [];
  const service = (id, kind) => ({
    getJob: async () => ({ running: kind !== null, id, kind }),
    cancelJob: async job => { stopped.push(job); },
  });
  await endPlanning(service('a', 'preview'));
  assert.deepEqual(stopped, ['a']);
  for (const kind of ['organize', 'undo', 'duplicates']) await endPlanning(service('b', kind));
  await endPlanning(service(null, null));
  assert.deepEqual(stopped, ['a']);
  await endPlanning({ getJob: async () => { throw new ApiError(0, 'Failed to fetch'); } });
});

test('looking through a folder is making its plan: the page never asks the old way', () => {
  assert.equal('scanFolder' in api, false);
  const files = [];
  const walk = dir => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) walk(path);
      else if (/\.(ts|tsx)$/.test(name)) files.push(path);
    }
  };
  walk(SRC);
  for (const file of files) assert.doesNotMatch(readFileSync(file, 'utf8'), /\/api\/scan\b/, file);
  // The options rebuild the plan 300 ms after the last change.
  assert.match(readFileSync(join(SRC, 'hooks', 'usePlan.ts'), 'utf8'), /export const UPDATE_DELAY_MS = 300;/);
  for (const old of ['SourcePicker', 'FilterPanel', 'FileTypeGrid', 'StatsPanel', 'ActionBar', 'ProgressBar', 'CategoryManager']) {
    assert.equal(existsSync(join(SRC, 'components', `${old}.tsx`)), false, old);
  }
});

test('two paths name the same folder whatever the case and slashes on Windows, and exactly elsewhere', () => {
  assert.ok(samePath('C:\\Users\\Me\\Downloads\\', 'c:/users/me/downloads'));
  assert.ok(samePath('/home/me/Downloads/', '/home/me/Downloads'));
  assert.ok(!samePath('/home/me/Downloads', '/home/me/downloads'));
  assert.ok(isInside('C:\\Users\\me\\OneDrive\\Desktop\\Work', 'C:\\Users\\me\\OneDrive\\Desktop'));
  assert.ok(!isInside('C:\\Users\\me\\OneDrive\\Desktop2', 'C:\\Users\\me\\OneDrive\\Desktop'));
  assert.ok(isInside('C:\\Data', 'C:\\'));
  assert.ok(isInside('/home', '/'));
});

test('recent folders: the latest first, each once, at most five, kept on this computer', () => {
  let list = [];
  for (const f of ['C:\\a', 'C:\\b', 'C:\\c', 'C:\\d', 'C:\\e', 'C:\\f']) list = addRecent(list, f);
  assert.equal(RECENT_LIMIT, 5);
  assert.deepEqual(list, ['C:\\f', 'C:\\e', 'C:\\d', 'C:\\c', 'C:\\b']);
  assert.deepEqual(addRecent(list, 'c:/d/'), ['c:/d/', 'C:\\f', 'C:\\e', 'C:\\c', 'C:\\b']);
  const kept = new Map();
  const storage = { getItem: k => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, v) };
  // None kept yet, so the file service's list may seed it.
  assert.equal(readRecent(storage), null);
  saveRecent(list, storage);
  assert.deepEqual(readRecent(storage), list);
  // Clear recent folders keeps an empty list, which the file service's list does not refill.
  saveRecent([], storage);
  assert.deepEqual(readRecent(storage), []);
  const [key] = kept.keys();
  kept.set(key, JSON.stringify(['C:\\a', 7, '', null, 'C:\\b']));
  assert.deepEqual(readRecent(storage), ['C:\\a', 'C:\\b']);
  kept.set(key, '{not a list');
  assert.equal(readRecent(storage), null);
  // Storage that is turned off loses the list, and nothing breaks.
  const blocked = { getItem() { throw new Error('denied'); }, setItem() { throw new Error('denied'); } };
  assert.equal(readRecent(blocked), null);
  assert.doesNotThrow(() => saveRecent(list, blocked));
});

test('Welcome offers Downloads, Desktop and up to three recent folders, each once, and says what syncs them', () => {
  const known = {
    downloads: { path: 'C:\\Users\\me\\Downloads', synced: null },
    desktop: { path: 'C:\\Users\\me\\OneDrive\\Desktop', synced: 'OneDrive' },
  };
  const recent = ['C:\\Users\\me\\downloads', 'D:\\Photos', 'C:\\Users\\me\\OneDrive\\Desktop\\Work', 'E:\\a', 'E:\\b'];
  const choices = welcomeChoices(known, recent);
  assert.deepEqual(choices.map(c => [c.name, c.line]), [
    ['Downloads', 'C:\\Users\\me\\Downloads'],
    ['Desktop', 'C:\\Users\\me\\OneDrive\\Desktop, synced with OneDrive'],
    ['Photos', 'D:\\Photos'],
    ['Work', 'C:\\Users\\me\\OneDrive\\Desktop\\Work, synced with OneDrive'],
    ['a', 'E:\\a'],
  ]);
  assert.equal(syncedBy('C:\\Users\\me\\Downloads\\x', known), null);
  assert.equal(pathLine('D:\\x', null), 'D:\\x');
  // The latest folder starts chosen when it is listed, else the first choice.
  assert.equal(firstChoice(choices, ['D:\\Photos']), 'D:\\Photos');
  assert.equal(firstChoice(choices, recent), 'C:\\Users\\me\\Downloads');
  assert.equal(firstChoice(choices, ['Z:\\gone']), 'C:\\Users\\me\\Downloads');
  // Without the desktop app the page knows no Downloads or Desktop: only recent folders.
  assert.deepEqual(welcomeChoices(null, ['/home/me/in']).map(c => [c.name, c.line]), [['in', '/home/me/in']]);
  assert.deepEqual(welcomeChoices(null, []), []);
  assert.equal(firstChoice([], []), null);
  // The Change folder menu lists all five, each with its full path.
  assert.deepEqual(recentChoices(recent, known).map(c => c.name), ['downloads', 'Photos', 'Work', 'a', 'b']);
});

test('the Options line sums up the options, and names what is not the default', () => {
  const rules = ['image', 'documents', 'other_files'].map(name => ({ name, extensions: [], destination: '' }));
  assert.equal(optionsLine(DEFAULT_OPTIONS, rules), 'with subfolders, all file types, no filters');
  assert.equal(
    optionsLine({ ...DEFAULT_OPTIONS, recursive: false, leftOut: ['image'], filters: { min_size_mb: 1 } }, rules),
    'without subfolders, 2 of 3 file types, 1 filter');
  assert.equal(
    optionsLine({
      ...DEFAULT_OPTIONS, filters: { after_date: '2026-01-01', ext_whitelist: ['.pdf'], ext_blacklist: [] },
      moveUnknown: true,
    }, rules),
    'with subfolders, all file types, 2 filters, files that fit no rule move to Other');
  // An empty list of allowed types is a filter: it lets nothing through.
  assert.equal(filterCount({ ext_whitelist: [] }), 1);
  assert.equal(filterCount({ min_size_mb: 0, before_date: '', ext_blacklist: ['.iso'] }), 2);
  assert.equal(leftOutLine([], rules), '');
  assert.equal(leftOutLine(['image'], rules), 'Files of the Image rule stay where they are.');
  assert.equal(leftOutLine(['other_files', 'image'], rules), 'Files of the Image and Other Files rules stay where they are.');
});

const stayReasonOf = (reason, code) => Object.keys(planCounts({ items: [], skipped: [{ source: 'x', reason, match: null, code }], filtered_out: 0 }).reasons)[0];

test('a row that stays is counted by its code, and by its sentence only when it has none', () => {
  // The code wins over a sentence that was reworded.
  assert.equal(stayReasonOf('Kept for now', 'cloud_only'), 'cloud');
  assert.equal(stayReasonOf('Hidden', 'system'), 'hidden');
  assert.equal(stayReasonOf("Category 'music' has no destination folder", 'no_destination'), 'no_rule');
  assert.equal(stayReasonOf('Name Windows cannot use', 'reserved_name'), 'other');
  // No code, or one this page does not know yet: the sentence decides.
  assert.equal(stayReasonOf('Unfinished download'), 'unfinished');
  assert.equal(stayReasonOf('Cloud-only file', 'left_alone'), 'cloud');
  assert.equal(stayReasonOf('Something new'), 'other');
});

test('where files will go: a row per folder, most files first', () => {
  const rows = destinations([
    item('image', 'C:\\in\\Image\\a.jpg', 10), item('image', 'C:\\in\\Image\\b.jpg', 10),
    item('documents', 'C:\\in\\PDF\\c.pdf', 50), item('image', 'C:\\in\\PDF\\d.jpg', 1),
    item('music', 'D:\\Music\\e.mp3', 5), item('documents', 'C:\\in\\PDF\\f.pdf', 50), item('image', 'C:\\in\\Image\\g.jpg', 10),
  ]);
  assert.deepEqual(rows, [
    // Three files each: the larger row first.
    { folder: 'C:\\in\\PDF', categories: ['documents', 'image'], files: 3, size: 101 },
    { folder: 'C:\\in\\Image', categories: ['image'], files: 3, size: 30 },
    { folder: 'D:\\Music', categories: ['music'], files: 1, size: 5 },
  ]);
  assert.deepEqual(destinations([]), []);
  // A row whose files leave a synced folder or this drive says so, and how many when not all do
  const away = (over, target = 'C:\\in\\Image\\a.jpg') => ({ ...item('image', target), ...over });
  const said = items => destinations(items).map(d => d.details?.map(x => x.text));
  assert.deepEqual(said([away({ leaves_sync: 'OneDrive' }), away({ leaves_sync: 'OneDrive' })]), [['Leaves OneDrive']]);
  assert.deepEqual(said([away({ leaves_sync: 'OneDrive', cross_drive: 'D:' }), away({ leaves_sync: null })]),
    [['1 leaves OneDrive', '1 to another drive']]);
  assert.deepEqual(said([away({ cross_drive: 'D:' })]), [['Another drive']]);
  assert.deepEqual(said([away({ leaves_sync: null, cross_drive: null })]), [undefined]);
  assert.equal(destinationText('C:\\Users\\me\\Downloads', 'C:\\Users\\me\\Downloads\\Image'), 'Downloads\\Image');
  assert.equal(destinationText('/home/me/Downloads', '/home/me/Downloads/Image'), 'Downloads/Image');
  assert.equal(destinationText('C:\\Users\\me\\Downloads', 'D:\\Sorted\\Image'), 'D:\\Sorted\\Image');
  assert.equal(destinationText('C:\\in', 'C:\\in2\\Image'), 'C:\\in2\\Image');
});

test('the strip shows each folder and what stays as shares of the whole, in words too', () => {
  const rows = [{ categories: ['images'], files: 1200 }, { categories: ['documents', 'music'], files: 58 }];
  assert.deepEqual(shareOfAll(rows, 53, 'en-US'), { pieces: [1200, 58], stay: 53, label: 'Images 1,200, Documents and Music 58, staying 53' });
  assert.equal(shareOfAll(rows, 0, 'en-US').label, 'Images 1,200, Documents and Music 58');
  // The title in two parts still says the same
  for (const title of ['212 files can go into 6 folders. 53 will stay where they are.', 'Nothing needs to move.', 'Updating the plan…']) {
    assert.equal(answerAndRest(title).filter(Boolean).join(' '), title);
  }
  assert.deepEqual(answerAndRest('212 files can go into 6 folders. 53 will stay where they are.'),
    ['212 files can go into 6 folders.', '53 will stay where they are.']);
});

test('the summary always adds up: each item moves or stays, and is counted once', () => {
  const p = plan('p', [
    item('image', 'C:\\in\\Image\\a.jpg'), item('image', 'C:\\in\\Image\\b.jpg'), item('documents', 'C:\\in\\PDF\\c.pdf'),
  ], [stays('project', 'Project folder, kept whole (.git)'), stays('no_rule', 'Type in no category'), stays('hidden', 'Hidden')], 2);
  const c = planCounts(p);
  assert.equal(itemsLine('C:\\in', c, 'en-US'), 'in has 8 items.');
  // The size is that of what moves and what stays, and what nobody measured is said
  const MB = 1024 ** 2;
  const size = (staying, subfolders = true) => folderSize({ total_size_bytes: 3 * MB, staying_size: staying }, subfolders);
  const all = { bytes: 2 * MB, files: 3, folders_not_measured: 0, files_not_measured: 0 };
  assert.equal(itemsLine('C:\\in', c, 'en-US', size(all)), 'in has 8 items (5.0 MB).');
  assert.equal(itemsLine('C:\\in', c, 'en-US', size({ ...all, folders_not_measured: 2, files_not_measured: 1 }, false)),
    'in has 8 items (5.0 MB, without 2 folders that stay whole, 1 file that could not be read and its subfolders).');
  assert.equal(itemsLine('C:\\in', c, 'en-US', size(undefined)), 'in has 8 items.', 'an older file service');
  assert.equal(planTitle(c, 'en-US'), '3 files can go into 2 folders. 5 will stay where they are.');
  // The same for any mix of rows: the rows add up to what moves, and the reasons to what stays.
  let seed = 7;
  const random = n => (seed = (seed * 48271) % 2147483647) % n;
  const codes = ['project', 'hidden', 'no_rule', 'identical', 'unreadable', 'in_place', 'cloud_only', 'reserved_name'];
  for (let round = 0; round < 200; round++) {
    const items = Array.from({ length: random(30) }, (_, i) =>
      item(['image', 'documents', 'music'][random(3)], `C:\\in\\${['Image', 'PDF', 'Music', 'Other'][random(4)]}\\${i}`, random(5000)));
    const left = Array.from({ length: random(20) }, () => stays(codes[random(codes.length)]));
    const n = planCounts(plan('p', items, left, random(4)));
    const rows = destinations(items);
    assert.equal(n.total, n.move + n.stay);
    assert.equal(rows.reduce((sum, r) => sum + r.files, 0), n.move);
    assert.equal(rows.length, n.folders);
    assert.equal(Object.values(n.reasons).reduce((sum, v) => sum + v, 0), n.stay);
    assert.ok(rows.every((r, i) => i === 0 || rows[i - 1].files >= r.files));
  }
});

test('when nothing needs to move, the summary says why each item stays', () => {
  const none = planCounts(plan('p'));
  assert.equal(planTitle(none), 'Nothing needs to move.');
  assert.equal(nothingLine('C:\\Users\\me\\Downloads', none), 'There are no files in Downloads.');
  const one = planCounts(plan('p', [], [stays('hidden', 'Hidden')]));
  assert.equal(nothingLine('C:\\Users\\me\\Downloads', one),
    'The only item in Downloads is in place or stays for a reason: 1 hidden or system file.');
  const three = planCounts(plan('p', [], [stays('in_place'), stays('in_place'), stays('project')]));
  assert.equal(nothingLine('C:\\Users\\me\\Downloads', three, 'en-US'),
    'All 3 items are in place or stay for a reason: 1 project folder and 2 already in place.');
});

test('the summary card shows one state, and a file service that is not running comes before any look', () => {
  const moves = planCounts(plan('p', [item('image', 'C:\\in\\Image\\a.jpg')]));
  const none = planCounts(plan('p'));
  const at = (over = {}) => summaryState({
    serviceDown: false, waiting: null, problem: false, tidied: false, filterProblem: false, counts: moves, ...over,
  });
  // A look that started before the file service stopped still waits, but it cannot end: the card
  // says what is wrong, and "Looking through never changes anything" and the rows go with the look.
  assert.equal(at({ serviceDown: true, waiting: 'look', problem: true }), 'down');
  assert.equal(at({ waiting: 'look', problem: true, tidied: true }), 'looking');
  assert.equal(at({ problem: true, tidied: true, filterProblem: true }), 'problem');
  assert.equal(at({ tidied: true, filterProblem: true }), 'tidied');
  assert.equal(at({ filterProblem: true, counts: null }), 'filters');
  assert.equal(at({ counts: null }), null);
  assert.equal(at({ counts: none }), 'nothing');
  assert.equal(at(), 'plan');
  // An update keeps the plan on screen, with the card marked busy until it comes
  assert.equal(at({ waiting: 'update' }), 'plan');
  // The window title follows the same rule: it says "Looking through" only while that is true
  assert.equal(lookingThrough({ serviceDown: false, waiting: 'look' }), true);
  assert.equal(lookingThrough({ serviceDown: true, waiting: 'look' }), false);
  assert.equal(lookingThrough({ serviceDown: false, waiting: 'update' }), false);
});

test('a shortcut beside a command shows as Ctrl+O, or Cmd+O on a Mac', () => {
  assert.equal(keyLabel('O', false), 'Ctrl+O');
  assert.equal(keyLabel('O', true), 'Cmd+O');
});
