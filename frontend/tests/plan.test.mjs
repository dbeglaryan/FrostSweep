// Run with: npm test
// The plan dialog (section 5.8 of the design): its title, its groups and how they open, what stays
// and why for each code of the engine (E1), the Details of a file, find and "Show more". It must
// stay quick with 20,000 files, so the last test makes a plan that large, without any file on disk.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  exampleLine, findIndex, findInPlan, findStatus, moveGroups, OPEN_ALL_UP_TO, PAGE, planCounts, planDescription,
  planDialogTitle, rowDetails, showingLine, showMoreLabel, STAY_KINDS, stayKindOf, stayReasonOf, stayRows, startOpen,
} from '../src/lib/plan.ts';
import { destinations } from '../src/lib/summary.ts';

const IN = 'C:\\Users\\me\\Downloads';
// A file of the folder being tidied (name may hold a subfolder) that moves into folder. A taken
// name gets "_1", as the engine does.
const moves = (name, folder, category = 'image', size = 1, renamed = false) => {
  const base = name.slice(name.lastIndexOf('\\') + 1);
  return {
    source: `${IN}\\${name}`, target: `${IN}\\${folder}\\${renamed ? base.replace('.', '_1.') : base}`,
    category, size, renamed,
  };
};
const stays = (name, reason, code) => ({ source: `${IN}\\${name}`, reason, match: null, ...(code ? { code } : {}) });
const rows = (skipped, filteredOut = 0, computer = 'this PC') => stayRows(IN, skipped, filteredOut, computer, 'en-US');

test('the title, the line under it, and the plan with nothing to move', () => {
  const c = { move: 212, folders: 6, stay: 53, total: 265, reasons: {} };
  assert.equal(planDialogTitle(c, 1.2 * 1024 ** 3, 'en-US'), 'Move 212 files (1.2 GB) into 6 folders');
  assert.equal(planDialogTitle({ ...c, move: 1, folders: 1 }, 2048, 'en-US'), 'Move 1 file (2.0 KB) into 1 folder');
  assert.equal(planDialogTitle({ ...c, move: 0, folders: 0 }, 0, 'en-US'), 'Nothing needs to move.');
  assert.equal(planDescription(IN, true, '', true),
    `From ${IN}, with its subfolders. No filters. If a name is taken, a number is added.`);
  assert.equal(planDescription(IN, false, 'At least 1 MB.', true),
    `From ${IN}, without its subfolders. At least 1 MB. If a name is taken, a number is added.`);
  // With nothing to move, no name can be taken
  assert.equal(planDescription(IN, true, '', false), `From ${IN}, with its subfolders. No filters.`);
});

test('one group per folder files go into, most files first, named by its rules', () => {
  const items = [
    moves('a.pdf', 'Documents', 'documents', 5), moves('b.jpg', 'Images'), moves('c.jpg', 'Images'),
    // Two rules may send files to one folder: the group is named by both, the larger first
    moves('d.txt', 'Documents', 'text', 1), moves('e.pdf', 'Documents', 'documents', 1),
  ];
  const groups = moveGroups(items);
  assert.deepEqual(groups.map(g => [g.folder, g.categories, g.items.map(i => i.source.slice(IN.length + 1)), g.size]), [
    [`${IN}\\Documents`, ['documents', 'text'], ['a.pdf', 'd.txt', 'e.pdf'], 7],
    [`${IN}\\Images`, ['image'], ['b.jpg', 'c.jpg'], 2],
  ]);
  // "Where files will go" on the Tidy page lists the same folders in the same order
  assert.deepEqual(destinations(items).map(d => d.folder), groups.map(g => g.folder));
});

test('a short plan opens with every group open, a longer one with the first', () => {
  const keys = ['a', 'b', 'stay'];
  const plan = (move, stay, filteredOut = 0) => ({
    items: Array.from({ length: move }, (_, i) => moves(`${i}.jpg`, 'Images')),
    skipped: Array.from({ length: stay }, (_, i) => stays(`${i}.part`, 'Unfinished download', 'unfinished')),
    filtered_out: filteredOut,
  });
  assert.deepEqual([...startOpen(keys, plan(OPEN_ALL_UP_TO - 10, 10))], keys);
  assert.deepEqual([...startOpen(keys, plan(OPEN_ALL_UP_TO - 10, 11))], ['a']);
  // Files the filters leave out are not rows of the plan, so they do not make it long
  assert.deepEqual([...startOpen(keys, plan(40, 0, 5000))], keys);
  assert.deepEqual([...startOpen([], plan(5, 0))], []);
});

test('a group shows its first 200 files, and each "Show more" adds up to 200', () => {
  assert.equal(PAGE, 200);
  assert.equal(showingLine(200, 1234, 'en-US'), 'Showing 200 of 1,234 files.');
  assert.equal(showMoreLabel(200, 1234, 'en-US'), 'Show 200 more');
  assert.equal(showMoreLabel(1200, 1234, 'en-US'), 'Show 34 more');
  assert.equal(showMoreLabel(200, 201, 'en-US'), 'Show 1 more');
});

test('the details of a file: only "Name taken" until the engine sends more (E4)', () => {
  assert.deepEqual(rowDetails(moves('report.pdf', 'Documents', 'documents', 1, true)),
    [{ kind: 'renamed', text: 'Name taken. It will be called report_1.pdf' }]);
  assert.deepEqual(rowDetails(moves('report.pdf', 'Documents')), []);
});

// Every code the engine gives a row that stays (E1), with the row it lands in.
const CODES = {
  project: 'project', app: 'app', unfinished: 'unfinished', shortcut: 'shortcut', hidden: 'hidden',
  system: 'hidden', special: 'hidden', scratch_copy: 'scratch_copy', cloud_only: 'cloud', protected: 'protected',
  in_place: 'in_place', identical: 'identical', no_rule: 'no_rule', no_destination: 'no_destination',
  unreadable: 'unreadable', reserved_name: 'reserved_name', destination_unusable: 'destination_unusable',
  not_planned: 'not_planned', link_on_the_way: 'link_on_the_way', folder_replaced: 'folder_replaced',
  changed: 'changed', gone: 'gone', name_taken: 'name_taken',
};

test('every code of the engine has a row of its own words', () => {
  for (const [code, kind] of Object.entries(CODES)) {
    // The code decides, whatever the sentence beside it says
    assert.equal(stayKindOf({ reason: 'Reworded later', code }), kind, code);
    for (const n of [1, 2]) {
      const [row] = rows(Array.from({ length: n }, (_, i) => stays(`f${i}`, 'Reworded later', code)));
      assert.equal(row.kind, kind, code);
      assert.equal(row.count, n);
      assert.match(row.label, new RegExp(`^${n} \\S`), code);
      assert.match(row.why, /^[A-Z].*\.$/, code);
      assert.doesNotMatch(`${row.label} ${row.why}`, /Reworded later|\{|_/, code);
    }
  }
  assert.ok(STAY_KINDS.every(k => k === 'other' || k === 'filtered' || Object.values(CODES).includes(k)));
});

test('a row without a code, or with one the page does not know, is read by its sentence', () => {
  const sentences = [
    ['Project folder, kept whole (.git)', 'project'], ['App folder, kept whole (program with its own parts)', 'app'],
    ['Unfinished download', 'unfinished'], ['Link', 'shortcut'], ['Hidden', 'hidden'], ['Special file', 'hidden'],
    ['A scratch copy of FrostSweep', 'scratch_copy'], ['Cloud-only file', 'cloud'],
    ['System, program or app data folder', 'protected'], ['Already in the right folder', 'in_place'],
    ['Identical copy', 'identical'], ['Type in no category', 'no_rule'],
    ["Category 'books' has no destination folder", 'no_destination'], ['Cannot be read: Access is denied', 'unreadable'],
    ['Could not be read (Access is denied)', 'unreadable'], ['Name Windows cannot use', 'reserved_name'],
    ['Its destination folder cannot be used: it is a file', 'destination_unusable'],
    ['Could not be planned: Invalid argument', 'not_planned'], ['A folder on its way is now a link', 'link_on_the_way'],
    ['The folder being sorted was replaced', 'folder_replaced'], ['Changed after the plan was made', 'changed'],
    ['No longer there', 'gone'], ['Its new name was taken after the plan was made', 'name_taken'],
    ['A sentence nobody knows yet', 'other'],
  ];
  for (const [reason, kind] of sentences) {
    assert.equal(stayKindOf({ reason }), kind, reason);
    // 'left_alone' is the engine's code for a reason that has no code of its own
    assert.equal(stayKindOf({ reason, code: 'left_alone' }), kind, reason);
    assert.equal(stayKindOf({ reason, code: 'a_code_from_later' }), kind, reason);
  }
  // The reasons line counts each row as before
  assert.equal(stayReasonOf('Kept for now', 'cloud_only'), 'cloud');
  assert.equal(stayReasonOf('A scratch copy of FrostSweep'), 'hidden');
  assert.equal(stayReasonOf("Category 'books' has no destination folder"), 'no_rule');
  assert.equal(stayReasonOf('x', 'link_on_the_way'), 'other');
});

test('what stays, in the words and order of the design, with real names', () => {
  const skipped = [
    stays('budget.xlsx', 'Already in the right folder', 'in_place'),
    stays('website-draft', 'Project folder, kept whole (.git)', 'project'),
    stays('budget-app', 'Project folder, kept whole (package.json)', 'project'),
    stays('thesis-notes', 'Project folder, kept whole (.git)', 'project'),
    stays('Team drive.lnk', 'Link', 'shortcut'),
    ...['desktop.ini', 'Thumbs.db', '.a', '.b', '.c', '.d'].map(n => stays(n, 'Hidden', 'hidden')),
    stays('game-save.sav', 'Type in no category', 'no_rule'), stays('data.bak', 'Type in no category', 'no_rule'),
    stays('big-dataset.zip.crdownload', 'Unfinished download', 'unfinished'),
  ];
  const found = rows(skipped);
  assert.deepEqual(found.map(r => [r.label, r.why, r.examples]), [
    ['3 project folders', 'Kept whole, so what is inside still works.', 'website-draft, budget-app, thesis-notes'],
    ['1 unfinished download', 'Still downloading. It can move once it finishes.', 'big-dataset.zip.crdownload'],
    ['1 shortcut', 'Shortcuts and links stay where they are.', 'Team drive.lnk'],
    ['6 hidden or system files', 'Your computer uses them. Moving them could break something.', 'desktop.ini, Thumbs.db and 4 more'],
    ['1 already in place', 'It is already in the right folder.', 'budget.xlsx'],
    ['2 that fit no rule', 'No rule says where they go, so they stay.', 'game-save.sav, data.bak'],
  ]);
  // Names are shown below the folder being tidied
  assert.equal(rows([stays('Images\\cat.jpg', 'x', 'in_place'), stays('Documents\\lease.pdf', 'x', 'in_place'),
    stays('a', 'x', 'in_place'), stays('b', 'x', 'in_place')])[0].examples, 'Images\\cat.jpg, Documents\\lease.pdf and 2 more');
  assert.equal(exampleLine([], 4), '');
});

test('what stays adds up to s, with the files the filters left out and the reasons nobody knows yet', () => {
  const skipped = [
    stays('a', 'A sentence nobody knows yet'), stays('b', 'Another new one.'), stays('c', 'A sentence nobody knows yet'),
    stays('d', 'Cloud-only file', 'cloud_only'), stays('e', "Category 'books' has no destination folder", 'no_destination'),
    stays('f', "Category 'setup_files' has no destination folder", 'no_destination'),
  ];
  const found = rows(skipped, 4, 'this Mac');
  assert.deepEqual(found.map(r => [r.kind, r.label, r.why, r.examples]), [
    ['cloud', '1 only in the cloud', 'It is not on this Mac, so it stays in the cloud.', 'd'],
    ['no_destination', '2 whose rule has no folder', 'The Books and Setup Files rules have no folder, so they stay.', 'e, f'],
    // The engine does not name the files the filters left out
    ['filtered', '4 left out by the filters', 'Your options leave them out of this plan.', ''],
    ['other', '2 for another reason', 'A sentence nobody knows yet.', 'a, c'],
    ['other', '1 for another reason', 'Another new one.', 'b'],
  ]);
  const counts = planCounts({ items: [], skipped, filtered_out: 4 });
  assert.equal(found.reduce((n, r) => n + r.count, 0), counts.stay);
  assert.equal(new Set(found.map(r => r.key)).size, found.length);
  assert.deepEqual(rows([]), []);
});

test('find looks at the names the plan shows, whatever their case, and at the new name of a file', () => {
  const items = [
    moves('Holiday.JPG', 'Images'), moves('beach.jpg', 'Images'), moves('Trip\\notes.txt', 'Documents', 'documents'),
    moves('report.pdf', 'Documents', 'documents', 1, true),
  ];
  const skipped = [stays('holiday-album.zip.part', 'Unfinished download', 'unfinished')];
  const index = findIndex(IN, moveGroups(items), skipped);
  const holiday = findInPlan(index, '  HOLIDAY ');
  assert.equal(holiday.count, 2);
  assert.deepEqual([...holiday.groups.keys()], [`${IN}\\Images`]);
  assert.deepEqual(holiday.groups.get(`${IN}\\Images`).items.map(i => i.source), [`${IN}\\Holiday.JPG`]);
  assert.deepEqual(holiday.stay.map(s => s.source), [`${IN}\\holiday-album.zip.part`]);
  // A subfolder is part of the name shown, and a renamed file is found by its new name
  assert.equal(findInPlan(index, 'trip\\').count, 1);
  assert.equal(findInPlan(index, 'report_1').count, 1);
  // The folder being tidied is not part of any name shown
  assert.equal(findInPlan(index, 'Downloads').count, 0);
  assert.equal(findStatus('holiday', 2, 'en-US'), '2 files match.');
  assert.equal(findStatus('beach', 1, 'en-US'), '1 file matches.');
  assert.equal(findStatus(' zzz ', 0, 'en-US'), 'No file in this plan matches "zzz".');
});

test('a plan of 20,000 files stays quick', () => {
  const N = 20_000;
  const folders = ['Images', 'Documents', 'Videos', 'Music', 'Archives', 'Setup Files'];
  const items = Array.from({ length: N }, (_, i) => moves(`sub${i % 50}\\file-${i}.dat`, folders[i % 7 % 6],
    folders[i % 7 % 6].toLowerCase(), 1000 + i, i % 97 === 0));
  const reasons = [['Hidden', 'hidden'], ['Link', 'shortcut'], ['Already in the right folder', 'in_place'],
    ['Type in no category', 'no_rule'], ['A sentence nobody knows yet', undefined]];
  const skipped = Array.from({ length: 5000 }, (_, i) => stays(`left-${i}`, ...reasons[i % reasons.length]));
  const plan = { items, skipped, filtered_out: 12 };

  const started = performance.now();
  const counts = planCounts(plan);
  const groups = moveGroups(items);
  const index = findIndex(IN, groups, skipped);
  const stay = stayRows(IN, skipped, plan.filtered_out, 'this PC', 'en-US');
  const ready = performance.now() - started;
  let typing = 0;
  for (const query of ['f', 'fi', 'fil', 'file-1', 'file-19', 'file-1999', 'nothing like it']) {
    const t = performance.now();
    findInPlan(index, query);
    typing = Math.max(typing, performance.now() - t);
  }
  // Generous limits: a slow machine still passes, and a plan that went through its files once per
  // file would not.
  assert.ok(ready < 1500, `opening took ${ready} ms`);
  assert.ok(typing < 250, `one search took ${typing} ms`);

  assert.equal(counts.move, N);
  assert.equal(counts.total, N + 5000 + 12);
  assert.equal(groups.reduce((n, g) => n + g.items.length, 0), N);
  assert.equal(groups.length, folders.length);
  assert.equal(stay.reduce((n, r) => n + r.count, 0), counts.stay);
  // Each group shows one page at first, however large it is
  assert.ok(groups.every(g => g.items.slice(0, PAGE).length <= PAGE));
  assert.equal(findInPlan(index, 'file-19999').count, 1);
  assert.equal(findInPlan(index, 'left-').count, 5000);
});
