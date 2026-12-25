// Run with: npm test   (needs Node 22.18 or newer, which reads TypeScript directly)
import test from 'node:test';
import assert from 'node:assert/strict';
import { describeFilters, NO_TYPES, parseExtensions, ruleFilters } from '../src/lib/filters.ts';
import { countFiles, countItems, formatSize } from '../src/lib/format.ts';
import {
  categoryKey, categoryNameProblem, leftAloneCounts, moveGroups, planCounts, planFooter, planTitle,
  reasonsLine, relativeTo, stayLine, stayRows,
} from '../src/lib/plan.ts';

// "File types to sort" ticks whole rules. A type belongs to the first rule that lists
// it, as the engine sorts, so ".JPG" in documents is image's.
const RULES = [
  { name: 'image', extensions: ['.jpg', '.png'], destination: '/d/Image' },
  { name: 'documents', extensions: ['.pdf', '.txt', '.JPG'], destination: '/d/PDF' },
];
const pick = (typed, ...leftOut) => ruleFilters(typed, RULES, new Set(leftOut));

test('extensions are split, lower-cased, dotted and unique', () => {
  assert.deepEqual(parseExtensions('.PDF, jpg;.tmp  .pdf, .'), ['.pdf', '.jpg', '.tmp']);
  assert.deepEqual(parseExtensions(' , '), []);
});

test('every rule ticked adds no filter, none ticked is a problem', () => {
  assert.deepEqual(pick({}), { filters: {}, problem: null });
  assert.equal(pick({}, 'image', 'documents').problem, NO_TYPES);
  assert.equal(NO_TYPES, 'No file types are chosen, so nothing would move.');
});

test('no rules to choose from is not a problem', () => {
  assert.equal(ruleFilters({}, [], new Set()).problem, null);
});

test('a rule left out and the typed lists are both respected', () => {
  // The files of a rule that is not ticked stay: the file service is told the rule by its name,
  // and the typed lists are sent as they are.
  assert.deepEqual(pick({}, 'image').filters, { leave_categories: ['image'] });
  assert.deepEqual(pick({ ext_blacklist: ['.iso'] }, 'documents').filters, { ext_blacklist: ['.iso'], leave_categories: ['documents'] });
  assert.deepEqual(pick({ ext_whitelist: ['.pdf'] }, 'image').filters, { ext_whitelist: ['.pdf'], leave_categories: ['image'] });
  assert.match(pick({ ext_whitelist: ['.jpg'] }, 'image').problem, /Only these/);
  assert.match(pick({ ext_whitelist: ['.jpg', '.pdf'], ext_blacklist: ['.pdf'] }, 'image').problem, /Only these/);
  assert.equal(pick({ ext_whitelist: ['.jpg', '.pdf'] }, 'image').problem, null);
});

test('a rule that is gone is not sent as left out', () => {
  // The file service refuses a name it does not know, and the page keeps the names of rules that
  // were deleted while they were not ticked.
  assert.deepEqual(pick({}, 'deleted_rule').filters, {});
  assert.deepEqual(pick({}, 'deleted_rule', 'image').filters, { leave_categories: ['image'] });
});

test('a type a ticked rule takes as part of a longer one can still move', () => {
  const rules = [{ name: 'archives', extensions: ['.gz'] }, { name: 'backups', extensions: ['.tar.gz'] }];
  assert.equal(ruleFilters({ ext_whitelist: ['.gz'] }, rules, new Set(['archives'])).problem, null);
  assert.match(ruleFilters({ ext_whitelist: ['.tar.gz'] }, rules, new Set(['backups'])).problem, /Only these/);
});

test('filters are described in one sentence', () => {
  assert.equal(describeFilters({}), '');
  assert.equal(describeFilters({ ext_blacklist: ['.tmp'], min_size_mb: 0 }, 'en-US'), 'At least 0 MB and no .tmp files.');
  assert.equal(describeFilters({ after_date: '2026-12-01', min_size_mb: 1 }, 'en-US'), 'Changed after December 1, 2026 and at least 1 MB.');
  assert.equal(
    describeFilters({ before_date: '2026-01-31', max_size_mb: 2.5, ext_whitelist: ['.pdf', '.docx'], ext_blacklist: ['.iso', '.tmp'] }, 'en-US'),
    'Changed before January 31, 2026, at most 2.5 MB, only .pdf and .docx files and no .iso or .tmp files.');
  // An empty list of allowed types lets nothing through
  assert.equal(describeFilters({ ext_whitelist: [] }), 'No file types.');
  // Hungarian ends a date with a full stop of its own
  assert.equal(describeFilters({ after_date: '2026-12-01' }, 'hu-HU'), 'Changed after 2026. december 1.');
});

test('the plan is grouped by the folder files go into, most files first', () => {
  // One group per destination, so one rule with two folders is two groups
  const item = (category, target) => ({ source: 's', target, category, size: 2, renamed: false });
  const g = moveGroups([item('b', 'C:\\o\\b\\1'), item('a', '/o/x/1'), item('a', '/o/y/2'), item('a', '/o/y/3')]);
  assert.deepEqual(g.map(x => [x.folder, x.categories, x.items.length, x.size]), [
    ['/o/y', ['a'], 2, 4], ['/o/x', ['a'], 1, 2], ['C:\\o\\b', ['b'], 1, 2]]);
});

test('paths are shown below the chosen folder, and anything else whole', () => {
  assert.equal(relativeTo('C:\\in', 'C:\\in\\sub\\a.pdf'), 'sub\\a.pdf');
  assert.equal(relativeTo('/home/me/in', '/home/me/in/a.pdf'), 'a.pdf');
  assert.equal(relativeTo('C:\\', 'C:\\a.pdf'), 'a.pdf');
  // The folder itself is a row when it is a project kept whole.
  assert.equal(relativeTo('C:\\in', 'C:\\in'), 'C:\\in');
  assert.equal(relativeTo('C:\\in', 'C:\\in2\\a.pdf'), 'C:\\in2\\a.pdf');
});

test('sizes and counts read well', () => {
  assert.deepEqual([0, 1536, 5 * 1024 ** 3].map(b => formatSize(b, 'en-US')), ['0 bytes', '1.5 KB', '5.0 GB']);
  assert.deepEqual([1, 1234].map(n => countFiles(n, 'en-US')), ['1 file', '1,234 files']);
  assert.deepEqual([1, 2].map(n => countItems(n, 'en-US')), ['1 item', '2 items']);
});

test('a row that stays says why in plain words', () => {
  // The rows of "Stay where they are", by the engine's sentence when it sends no code
  const why = reason => stayRows('C:\\in', [{ source: 'C:\\in\\a', reason, match: null }], 0, 'this PC')[0];
  assert.deepEqual([why('Hidden').label, why('Hidden').why], ['1 hidden or system file', 'Your computer uses it. Moving it could break something.']);
  assert.equal(why('Identical copy').why, 'The same file is already in the folder it would go to.');
  assert.deepEqual([why('Project folder, kept whole (package.json)').label, why('Project folder, kept whole (package.json)').why],
    ['1 project folder', 'Kept whole, so what is inside still works.']);
  assert.equal(why("Category 'setup_files' has no destination folder").why, 'The Setup Files rule has no folder, so it stays.');
  // A sentence the page does not know yet is shown as the engine wrote it
  assert.deepEqual([why('Some new reason').label, why('Some new reason').why], ['1 for another reason', 'Some new reason.']);
});

// A row of the plan that stays, with the engine's reason.
const stays = reason => ({ source: 'C:\\in\\x', reason, match: null });
const moves = (target, size = 1) => ({ source: 'C:\\in\\f', target, category: 'c', size, renamed: false });

test('counting: N = m + s, and the reasons add up to s', () => {
  const plan = {
    items: [moves('C:\\o\\Images\\a.jpg'), moves('C:\\o\\Images\\b.jpg'), moves('C:\\o\\Docs\\c.pdf')],
    skipped: [
      stays('Project folder, kept whole (.git)'), stays('Project folder, kept whole (package.json)'),
      stays('App folder, kept whole (program with its own parts)'), stays('Unfinished download'), stays('Link'),
      stays('Hidden'), stays('Special file'), stays('Cloud-only file'), stays('System, program or app data folder'),
      stays('Already in the right folder'), stays('Identical copy'), stays('Type in no category'),
      stays("Category 'books' has no destination folder"), stays('Could not be read (Access is denied)'),
    ],
    filtered_out: 4,
  };
  const c = planCounts(plan);
  assert.equal(c.move, 3);
  assert.equal(c.folders, 2);
  // A file the filters left out stays where it is, so it is one of s
  assert.equal(c.stay, 14 + 4);
  assert.equal(c.total, c.move + c.stay);
  assert.equal(Object.values(c.reasons).reduce((a, b) => a + b, 0), c.stay);
  assert.equal(reasonsLine(c.reasons, 'en-US'),
    '2 project folders, 1 app, 1 unfinished download, 1 shortcut, 2 hidden or system files, 1 only in the cloud, '
    + '1 in a protected folder, 1 already in place, 1 exact copy already there, 2 that fit no rule, '
    + '1 that could not be read and 4 left out by your options');
  assert.equal(planTitle(c, 'en-US'), '3 files can go into 2 folders. 18 will stay where they are.');
  assert.equal(planFooter(c, 'en-US'), '3 files will move. 18 stay where they are.');
});

test('counting holds for any mix of rows', () => {
  const reasons = ['Hidden', 'Link', 'Unfinished download', 'Already in the right folder', 'Identical copy',
    'Type in no category', 'Project folder, kept whole (.git)', 'A sentence nobody knows yet'];
  let seed = 7;
  const next = n => (seed = (seed * 1103515245 + 12345) % 2 ** 31) % n;
  for (let round = 0; round < 50; round++) {
    const plan = {
      items: Array.from({ length: next(30) }, (_, i) => moves(`C:\\o\\${next(5)}\\${i}`)),
      skipped: Array.from({ length: next(30) }, () => stays(reasons[next(reasons.length)])),
      filtered_out: next(10),
    };
    const c = planCounts(plan);
    assert.equal(c.total, c.move + c.stay);
    assert.equal(c.move, plan.items.length);
    assert.equal(c.stay, plan.skipped.length + plan.filtered_out);
    assert.equal(Object.values(c.reasons).reduce((a, b) => a + b, 0), c.stay);
  }
});

test('the reasons line keeps its order, leaves out empty reasons and joins the last two with "and"', () => {
  assert.equal(reasonsLine({ no_rule: 2, project: 3, in_place: 39, shortcut: 1, unfinished: 2 }, 'en-US'),
    '3 project folders, 2 unfinished downloads, 1 shortcut, 39 already in place and 2 that fit no rule');
  assert.equal(reasonsLine({ identical: 1 }, 'en-US'), '1 exact copy already there');
  assert.equal(reasonsLine({}, 'en-US'), '');
});

test('one that stays, and nothing to move', () => {
  const one = planCounts({ items: [moves('C:\\o\\a\\1')], skipped: [stays('Link')], filtered_out: 0 });
  assert.equal(stayLine(one, 'en-US'), '1 stays where it is: 1 shortcut.');
  assert.equal(planFooter(one, 'en-US'), '1 file will move. 1 stays where it is.');
  assert.equal(planTitle(one, 'en-US'), '1 file can go into 1 folder. 1 will stay where it is.');
  const none = planCounts({ items: [], skipped: [stays('Already in the right folder')], filtered_out: 0 });
  assert.equal(planTitle(none, 'en-US'), 'Nothing needs to move.');
  assert.equal(planFooter(none, 'en-US'), 'Nothing will move. 1 stays where it is.');
  assert.equal(stayLine(planCounts({ items: [], skipped: [], filtered_out: 0 })), '');
});

test('what looking through leaves alone is counted with the same reasons', () => {
  const left = { total: 9, counts: { project: 2, link: 1, system: 1, special: 1, hidden: 2, 'cloud-only': 1, 'unknown type': 1 }, items: [] };
  assert.equal(reasonsLine(leftAloneCounts(left), 'en-US'),
    '2 project folders, 1 shortcut, 3 hidden or system files, 1 only in the cloud, 1 in a protected folder and 1 that fits no rule');
});

test('a new rule name is refused for the same reasons the backend refuses it', () => {
  assert.equal(categoryKey('  Setup   Files '), 'setup_files');
  assert.equal(categoryNameProblem('fonts', ['image']), null);
  assert.equal(categoryNameProblem('.config', []), null);
  assert.equal(categoryNameProblem('', []), 'Give the rule a name.');
  assert.equal(categoryNameProblem('image', ['image']), 'There is already a rule called "Image".');
  assert.match(categoryNameProblem('image_location', []), /cannot be used as a rule name/);
  // The default folder is Downloads/<name>. Each of these would lead out of it.
  for (const name of ['../desktop', 'a/b', 'a\\b', 'c:', '..', '.', '...']) {
    assert.match(categoryNameProblem(name, []), /cannot hold/, name);
  }
});
