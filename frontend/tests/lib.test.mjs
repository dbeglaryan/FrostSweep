// Run with: npm test   (needs Node 22.18 or newer, which reads TypeScript directly)
import test from 'node:test';
import assert from 'node:assert/strict';
import { describeFilters, effectiveFilters, parseExtensions } from '../src/lib/filters.ts';
import {
  categoryKey, categoryNameProblem, countFiles, countItems, describeSkip, formatSize, groupPlan, relativeTo,
} from '../src/lib/plan.ts';

const exts = ['.jpg', '.pdf', '.txt'];
const pick = (typed, ...selected) => effectiveFilters(typed, exts, new Set(selected));

test('extensions are split, lower-cased, dotted and unique', () => {
  assert.deepEqual(parseExtensions('.PDF, jpg;.tmp  .pdf, .'), ['.pdf', '.jpg', '.tmp']);
  assert.deepEqual(parseExtensions(' , '), []);
});

test('all types selected adds no filter, none selected is a problem', () => {
  assert.deepEqual(pick({}, ...exts), { filters: {}, problem: null });
  assert.match(pick({}).problem, /at least one/);
});

test('no types to choose from is not a problem', () => {
  assert.equal(effectiveFilters({}, [], new Set()).problem, null);
});

test('a partial selection and the typed list are both respected', () => {
  assert.deepEqual(pick({}, '.jpg').filters.ext_whitelist, ['.jpg']);
  assert.deepEqual(pick({ ext_whitelist: ['.pdf'] }, '.jpg', '.pdf').filters.ext_whitelist, ['.pdf']);
  assert.match(pick({ ext_whitelist: ['.txt'] }, '.jpg').problem, /Only these/);
});

test('filters are described in words', () => {
  assert.equal(describeFilters({}), '');
  assert.equal(describeFilters({ ext_blacklist: ['.tmp'], min_size_mb: 0 }), 'never .tmp; at least 0 MB');
});

test('the plan is grouped by category, largest first', () => {
  const item = (category, target) => ({ source: 's', target, category, size: 2, renamed: false });
  const g = groupPlan([item('b', 'C:\\o\\b\\1'), item('a', '/o/x/1'), item('a', '/o/y/2')]);
  assert.deepEqual(g.map(x => [x.category, x.items.length, x.size, x.folders]), [
    ['a', 2, 4, ['/o/x', '/o/y']], ['b', 1, 2, ['C:\\o\\b']]]);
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
  assert.deepEqual([0, 1536, 5 * 1024 ** 3].map(formatSize), ['0 B', '1.5 KB', '5.0 GB']);
  assert.deepEqual([1, 1234].map(countFiles), ['1 file', '1,234 files']);
  assert.deepEqual([1, 2].map(countItems), ['1 item', '2 items']);
});

test('a skipped row names the other copy when there is one', () => {
  assert.equal(describeSkip({ source: 'a', reason: 'Hidden', match: null }), 'Hidden');
  assert.equal(describeSkip({ source: 'a', reason: 'Identical copy', match: 'C:\\o\\a.pdf' }), 'Identical copy: C:\\o\\a.pdf');
});

test('a new category name is refused for the same reasons the backend refuses it', () => {
  assert.equal(categoryKey('  Setup   Files '), 'setup_files');
  assert.equal(categoryNameProblem('fonts', ['image']), null);
  assert.equal(categoryNameProblem('.config', []), null);
  assert.equal(categoryNameProblem('', []), 'Enter a name.');
  assert.match(categoryNameProblem('image', ['image']), /already exists/);
  assert.match(categoryNameProblem('image_location', []), /cannot be used/);
  // The default folder is Downloads/<name>. Each of these would lead out of it.
  for (const name of ['../desktop', 'a/b', 'a\\b', 'c:', '..', '.', '...']) {
    assert.match(categoryNameProblem(name, []), /cannot hold/, name);
  }
});
