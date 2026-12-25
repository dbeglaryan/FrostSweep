// Run with: npm test
// The plan dialog: its title, its groups and how they open, what stays
// and why for each code of the engine, find and "Show more". It must stay quick with 20,000 files, so
// the last test makes a plan that large, without any file on disk. The Details of a file and the
// notices are in details.test.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  categoryLabel, exampleLine, findIndex, findInPlan, findStatus, moveGroups, OPEN_ALL_UP_TO, PAGE, planCounts, planDescription,
  planDialogTitle, reasonsLine, showingLine, showMoreLabel, STAY_KINDS, stayKindOf, stayRows, startOpen, stayLine, targetsOf,
} from '../src/lib/plan.ts';
import { childRows, driveNotice, rowDetails, syncNotices, togetherLine } from '../src/lib/details.ts';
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
// What the reasons line counts one row as
const stayReasonOf = (reason, code) => Object.keys(planCounts({ items: [], skipped: [{ source: 'x', reason, match: null, code }], filtered_out: 0 }).reasons)[0];
const rows = (skipped, filteredOut = 0, computer = 'this PC') => stayRows(IN, skipped, filteredOut, computer, 'en-US');

test('a group and what stays list their files by name, and a set stays together', () => {
  const unit = (role, family) => ({ unit: { family, role, kind: 'live_photo' } });
  const files = ['x 10.jpg', 'x 2.heic', 'x 2.mov', 'x 1.jpg'].map(name => moves(name, 'Images'));
  Object.assign(files[1], unit('leader', files[1].source));
  Object.assign(files[2], unit('follower', files[1].source));
  const [group] = moveGroups(files);
  assert.deepEqual(group.items.map(i => i.source.slice(IN.length + 1)), ['x 1.jpg', 'x 2.heic', 'x 2.mov', 'x 10.jpg']);
  assert.equal(files[0].source, `${IN}\\x 10.jpg`, 'the plan keeps its order, which the run goes by');
  assert.deepEqual(rows([10, 9, 1, 2].map(n => stays(`f ${n}.psd`, 'x', 'no_rule')))[0].list, ['f 1.psd', 'f 2.psd', 'f 9.psd', 'f 10.psd']);
  assert.equal(rows([stays('holiday\u202Egpj.exe', 'x', 'no_rule')])[0].examples, 'holiday\uFFFDgpj.exe');
});

test('a rule is written with a capital at each word, also with accents and apostrophes', () => {
  const words = {
    setup_files: 'Setup Files', "kid's_drawings": "Kid's Drawings", 'kid’s_things': 'Kid’s Things', 'für_müller': 'Für Müller',
    'été_à_paris': 'Été À Paris', '3d_models': '3D Models', 'pdf-files': 'Pdf-Files', 'e\u0301te\u0301': 'E\u0301te\u0301',
  };
  for (const [name, label] of Object.entries(words)) assert.equal(categoryLabel(name), label);
});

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

// Every code the engine gives a row that stays, with the row it lands in.
const CODES = {
  project: 'project', app: 'app', unfinished: 'unfinished', shortcut: 'shortcut', hidden: 'hidden',
  system: 'hidden', special: 'hidden', scratch_copy: 'scratch_copy', cloud_only: 'cloud', protected: 'protected',
  in_place: 'in_place', identical: 'identical', no_rule: 'no_rule', no_destination: 'no_destination',
  unreadable: 'unreadable', reserved_name: 'reserved_name', destination_unusable: 'destination_unusable',
  not_planned: 'not_planned', link_on_the_way: 'link_on_the_way', folder_replaced: 'folder_replaced',
  changed: 'changed', gone: 'gone', name_taken: 'name_taken', family: 'family', family_no_name: 'family_no_name',
  saved_page: 'saved_page', saved_page_folder: 'saved_page_folder', put_back: 'put_back',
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
      assert.doesNotMatch(row.label, /another reason/, code);
    }
  }
  assert.ok(STAY_KINDS.every(k => k === 'other' || k === 'filtered' || k === 'identical_moves' || Object.values(CODES).includes(k)));
});

test('a copy of a file that moves in the same plan is not said to be a copy of one already there', () => {
  const goes = 'C:\\in\\Docs\\report.pdf';
  const copy = (name, match) => ({ source: `${IN}\\${name}`, reason: 'Identical', match, code: 'identical' });
  const skipped = [copy('report (1).pdf', goes), copy('old.pdf', 'C:\\in\\Docs\\old.pdf')];
  const items = [{ source: `${IN}\\report.pdf`, target: goes, category: 'documents', size: 1, renamed: false }];
  const found = stayRows(IN, skipped, 0, 'this PC', 'en-US', undefined, targetsOf(items));
  assert.deepEqual(found.map(r => [r.kind, r.label, r.why]), [
    ['identical', '1 exact copy already there', 'The same file is already in the folder it would go to.'],
    ['identical_moves', '1 exact copy of a file that moves', 'The same file goes to that folder in this plan, so this copy stays.'],
  ]);
  const counts = planCounts({ items, skipped, filtered_out: 0 });
  assert.equal(reasonsLine(counts.reasons, 'en-US'), '1 exact copy already there and 1 exact copy of a file that moves');
  assert.equal(counts.total, 3);
});

test('every name that the examples leave out can be listed, and what makes a folder a project', () => {
  const parts = Array.from({ length: 5 }, (_, i) => stays(`${i}.part`, 'Unfinished download', 'unfinished'));
  const [project, unfinished] = rows([...parts, stays('site', 'Project folder, kept whole (.git)', 'project')]);
  assert.deepEqual(unfinished.list, ['0.part', '1.part', '2.part', '3.part', '4.part']);
  assert.deepEqual(project.list, ['site, which holds .git']);
  assert.equal(project.examples, 'site');
  assert.deepEqual(rows(parts.slice(0, 3))[0].list, [], 'the examples say it all');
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
    ['Kept with a file it belongs with (movie.mkv)', 'family'],
    ['No free name for all the files kept together with it', 'family_no_name'],
    ['Its name is taken there, and a cue sheet finds its disc only under its own name', 'family_no_name'],
    ['Two of the files kept together with it differ only in capital letters or accents', 'family_no_name'],
    ['Moved, then put back, because a file kept together with it could not move (a.mov)', 'put_back'],
    ['Saved web page, kept together with its folder (page_files)', 'saved_page'],
    ['Part of a saved web page, kept together with it (page.html)', 'saved_page_folder'],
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

test('what stays, in plain words and a fixed order, with real names', () => {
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
    ['3 project folders', 'Kept whole, so what is inside still works.', 'budget-app, thesis-notes, website-draft'],
    ['1 unfinished download', 'Still downloading. It can move once it finishes.', 'big-dataset.zip.crdownload'],
    ['1 shortcut', 'Shortcuts and links stay where they are.', 'Team drive.lnk'],
    ['6 hidden or system files', 'Your computer uses them. Moving them could break something.', '.a, .b and 4 more'],
    ['1 already in place', 'It is already in the right folder.', 'budget.xlsx'],
    ['2 that fit no rule', 'No rule says where they go, so they stay.', 'data.bak, game-save.sav'],
  ]);
  // Names are shown below the folder being tidied
  assert.equal(rows([stays('Images\\cat.jpg', 'x', 'in_place'), stays('Documents\\lease.pdf', 'x', 'in_place'),
    stays('a', 'x', 'in_place'), stays('b', 'x', 'in_place')])[0].examples, 'a, b and 2 more');
  assert.equal(exampleLine([], 4), '');
});

test('files kept together that stay say with which file, and a saved web page why it needs its folder', () => {
  const kept = (name, other) => stays(name, `Kept with a file it belongs with (${other})`, 'family');
  const words = skipped => rows(skipped).map(r => [r.label, r.why, r.examples]);
  assert.deepEqual(words([kept('movie.srt', 'movie.mkv')]), [
    ['1 kept with a file that stays', 'It is kept together with movie.mkv, which stays, so it stays too.', 'movie.srt'],
  ]);
  assert.deepEqual(words([kept('movie.srt', 'movie.mkv'), kept('movie.en.srt', 'movie.mkv')]), [
    ['2 kept with files that stay', 'They are kept together with movie.mkv, which stays, so they stay too.', 'movie.en.srt, movie.srt'],
  ]);
  // Few names, however many files keep others where they are. A name is shown as it is, also "$&"
  assert.equal(words([kept('1', 'a (1).mkv'), kept('2', '$&.mkv'), kept('3', 'c.mkv'), kept('4', 'd.mkv')])[0][1],
    'They are kept together with a (1).mkv, $&.mkv and 2 more, which stay, so they stay too.');
  assert.equal(words([stays('1', 'Reworded', 'family')])[0][1], 'It is kept together with a file that stays, so it stays too.');
  assert.deepEqual(words([
    stays('recipe.html', 'Saved web page, kept together with its folder (recipe_files)', 'saved_page'),
    stays('recipe_files', 'Part of a saved web page, kept together with it (recipe.html)', 'saved_page_folder'),
  ]), [
    ['1 saved web page', 'It needs the folder beside it, so both stay where they are.', 'recipe.html'],
    ['1 kept with a saved web page', 'The page cannot show without it, so it stays where it is.', 'recipe_files'],
  ]);
  // The reasons line has words for them too, and still adds up
  const c = planCounts({ items: [], filtered_out: 0, skipped: [
    kept('a.srt', 'a.mkv'), stays('b.cue', 'x', 'family_no_name'), stays('c.html', 'x', 'saved_page'), stays('c_files', 'x', 'saved_page_folder'),
  ] });
  assert.equal(reasonsLine(c.reasons, 'en-US'), '2 kept together with other files, 1 saved web page and 1 kept with a saved web page');
});

test('files only in the cloud name the service that syncs the folder, when it is known', () => {
  const skipped = [stays('a', 'Cloud-only file', 'cloud_only'), stays('b', 'Cloud-only file', 'cloud_only'), stays('c', 'Link', 'shortcut')];
  const plan = { items: [], skipped, filtered_out: 0, synced: { service: 'OneDrive', folder: 'C:\\Users\\me\\OneDrive' } };
  assert.equal(stayLine(planCounts(plan), 'en-US'), '3 stay where they are: 1 shortcut and 2 only in OneDrive.');
  assert.equal(stayLine(planCounts({ ...plan, synced: null }), 'en-US'), '3 stay where they are: 1 shortcut and 2 only in the cloud.');
  const row = stayRows(IN, skipped, 0, 'this PC', 'en-US', 'OneDrive').find(r => r.kind === 'cloud');
  assert.deepEqual([row.label, row.why], ['2 only in OneDrive', 'They are not on this PC, so they stay in the cloud.']);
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
    ['filtered', '4 left out by your options', 'Your options leave them out of this plan.', ''],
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
    folders[i % 7 % 6].toLowerCase(), 1000 + i, i % 97 === 0)).map((item, i) => ({
    ...item,
    leaves_sync: i % 2 ? 'OneDrive' : null,
    cross_drive: i % 3 ? 'D:' : null,
    unit: { family: `${IN}\\sub${(i - i % 2) % 50}\\file-${i - i % 2}.dat`, role: i % 2 ? 'follower' : 'leader', kind: 'live_photo' },
  }));
  const reasons = [['Hidden', 'hidden'], ['Link', 'shortcut'], ['Already in the right folder', 'in_place'],
    ['Type in no category', 'no_rule'], ['Kept with a file it belongs with (a.mkv)', 'family'], ['A sentence nobody knows yet', undefined]];
  const skipped = Array.from({ length: 5000 }, (_, i) => stays(`left-${i}`, ...reasons[i % reasons.length]));
  const plan = { items, skipped, filtered_out: 12 };

  const started = performance.now();
  const counts = planCounts(plan);
  const groups = moveGroups(items);
  const index = findIndex(IN, groups, skipped);
  const stay = stayRows(IN, skipped, plan.filtered_out, 'this PC', 'en-US');
  // The Tidy page and the dialog each make these once for a plan
  const together = togetherLine(items, 'en-US');
  const notices = [...syncNotices({ ...plan, folder: IN }, 'plan', 'en-US'), driveNotice(IN, groups, 'en-US')];
  // A group makes the rows it shows only
  const shown = groups.map(g => g.items.slice(0, PAGE)).map(page => [childRows(page), page.map(i => rowDetails(i))]);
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

  assert.equal(together, 'Kept together: 10,000 Live Photos.');
  assert.deepEqual(notices.map(n => n.title), ['10,000 files would leave OneDrive.', '13,333 files go to another drive.']);
  assert.ok(shown.every(([child, details]) => child.length === PAGE && details.every(d => d.length <= 2)));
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
