// Run with: npm test
// Sizes, counts, plurals, dates and durations, as every view writes them. Each call
// names its locale, so the results are the same on any computer.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  countFiles, countFileTypes, countFolders, countItems, countRuns, extraCopiesUse, formatCount, formatDate,
  formatDay, formatNumber, formatSize, formatTimeLeft, formatWhen, fullStop, joinAnd, plural, receiptName, sentence,
} from '../src/lib/format.ts';

const size = bytes => formatSize(bytes, 'en-US');
const KB = 1024;
const MB = 1024 ** 2;
const GB = 1024 ** 3;

test('sizes have one decimal below 10 and none from 10 up', () => {
  // One in each unit
  assert.deepEqual([48 * KB, 412 * KB, 4.2 * MB, 18 * MB, 1.2 * GB].map(size), ['48 KB', '412 KB', '4.2 MB', '18 MB', '1.2 GB']);
  // Both sides of 10, in each unit
  assert.equal(size(9.9 * KB), '9.9 KB');
  assert.equal(size(10 * KB), '10 KB');
  assert.equal(size(10.4 * KB), '10 KB');
  assert.equal(size(9.9 * MB), '9.9 MB');
  assert.equal(size(10 * MB), '10 MB');
  assert.equal(size(9.9 * GB), '9.9 GB');
  assert.equal(size(10 * GB), '10 GB');
  // 9.96 rounds to 10.0, which is shown as 10, not as "10.0"
  assert.equal(size(9.96 * KB), '10 KB');
  assert.equal(size(1.04 * MB), '1.0 MB');
});

test('sizes under 1 KB are bytes, and no size has more than three digits', () => {
  assert.deepEqual([0, 1, 2, 999].map(size), ['0 bytes', '1 byte', '2 bytes', '999 bytes']);
  // 1,000 bytes would be four digits, so it is 1.0 KB. The same goes for 1,000 KB and more.
  assert.equal(size(1000), '1.0 KB');
  assert.equal(size(1000 * KB), '1.0 MB');
  assert.equal(size(1023 * MB), '1.0 GB');
  for (let bytes = 1; bytes < 2 ** 52; bytes = Math.ceil(bytes * 1.37) + 3) {
    const shown = size(bytes);
    const m = /^(\d{1,3})(\.\d)? (bytes?|KB|MB|GB|TB|PB)$/.exec(shown);
    assert.ok(m, `${bytes} is shown as ${shown}`);
    if (m[2]) assert.ok(Number(m[1]) < 10, `${shown} has a decimal at 10 or more`);
  }
});

test('sizes and counts follow the locale, with the digits 0 to 9', () => {
  assert.equal(formatSize(4.2 * MB, 'de-DE'), '4,2 MB');
  assert.equal(formatCount(1204, 'en-US'), '1,204');
  assert.equal(formatCount(1204, 'de-DE'), '1.204');
  assert.match(countFiles(1204, 'ar-EG'), /^1\D?204 files$/);
  assert.equal(formatNumber(0.25, 'en-US'), '0.25');
  assert.equal(formatNumber(3, 'en-US'), '3');
});

test('plurals', () => {
  const us = f => n => f(n, 'en-US');
  assert.deepEqual([0, 1, 2, 1234].map(us(countFiles)), ['0 files', '1 file', '2 files', '1,234 files']);
  assert.deepEqual([1, 2].map(us(countFolders)), ['1 folder', '2 folders']);
  assert.deepEqual([1, 2].map(us(countItems)), ['1 item', '2 items']);
  assert.deepEqual([1, 2].map(us(countRuns)), ['1 run', '2 runs']);
  assert.deepEqual([1, 2].map(us(countFileTypes)), ['1 file type', '2 file types']);
  assert.deepEqual([1, 2].map(us(extraCopiesUse)), ['1 extra copy uses', '2 extra copies use']);
  assert.equal(plural(1, 'set', 'sets', 'en-US'), '1 set');
});

test('today, yesterday and other days', () => {
  const now = new Date(2026, 11, 24, 15, 0);
  const gb = { locale: 'en-GB' };
  assert.equal(formatWhen(new Date(2026, 11, 24, 14, 2), now, gb), 'today at 14:02');
  assert.equal(formatWhen(new Date(2026, 11, 24, 14, 2), now, { ...gb, start: true }), 'Today at 14:02');
  assert.equal(formatWhen(new Date(2026, 11, 23, 9, 15), now, gb), 'yesterday at 09:15');
  assert.equal(formatWhen(new Date(2026, 11, 23, 9, 15), now, { ...gb, start: true }), 'Yesterday at 09:15');
  assert.equal(formatWhen(new Date(2026, 11, 18, 9, 15), now, gb), '18 December 2026, 09:15');
  // Two days ago is a date, even at the same time of day
  assert.equal(formatWhen(new Date(2026, 11, 22, 15, 0), now, gb), '22 December 2026, 15:00');
  // Yesterday across a month and a year
  assert.equal(formatWhen(new Date(2026, 1, 28, 23, 59), new Date(2026, 2, 1, 0, 1), gb), 'yesterday at 23:59');
  assert.equal(formatWhen(new Date(2026, 11, 31, 22, 0), new Date(2027, 0, 1, 8, 0), gb), 'yesterday at 22:00');
  // The engine writes local times without a zone
  assert.equal(formatWhen('2026-12-24T14:02:11', now, gb), 'today at 14:02');
  assert.equal(formatWhen('not a time', now, gb), 'not a time');
});

test('the clock and the order of a date follow the locale', () => {
  const now = new Date(2026, 11, 24, 15, 0);
  const us = { locale: 'en-US' };
  // An ordinary space before PM, which every font has
  assert.equal(formatWhen(new Date(2026, 11, 24, 14, 2), now, us), 'today at 2:02 PM');
  assert.equal(formatWhen(new Date(2026, 11, 18, 9, 15), now, us), 'December 18, 2026, 9:15 AM');
  assert.equal(formatWhen(new Date(2026, 11, 24, 0, 5), now, us), 'today at 12:05 AM');
  assert.equal(formatWhen(new Date(2026, 11, 24, 12, 0), now, us), 'today at 12:00 PM');
  assert.equal(formatWhen(new Date(2026, 11, 24, 0, 5), now, { locale: 'de-DE' }), 'today at 00:05');
  assert.equal(formatWhen(new Date(2026, 11, 18, 17, 28), now, { locale: 'de-DE' }), '18. Dezember 2026, 17:28');
});

test('without a locale, the format is that of the computer', () => {
  const at = new Date(2026, 9, 14, 17, 28);
  const { locale } = new Intl.DateTimeFormat().resolvedOptions();
  assert.equal(formatDate(at), formatDate(at, locale));
  assert.equal(formatWhen(at, at), formatWhen(at, at, { locale }));
});

test('months are never numbers alone, and digits and years are those of the date fields', () => {
  for (let month = 0; month < 12; month++) {
    assert.match(formatDate(new Date(2026, month, 1), 'en-GB'), /^1 [A-Z][a-z]{2,8} 2026$/);
    assert.match(formatDate(new Date(2026, month, 1), 'en-US'), /^[A-Z][a-z]{2,8} 1, 2026$/);
  }
  for (const locale of ['ar-EG', 'th-TH']) assert.match(formatDate(new Date(2026, 9, 14), locale), /^14 .*2026$/, locale);
  assert.equal(formatDay('2026-12-01', 'en-GB'), '1 December 2026');
  assert.equal(formatDay('2026-01-31', 'en-US'), 'January 31, 2026');
  assert.equal(formatDay('0024-01-31', 'en-US'), 'January 31, 24', 'a year that is still being typed');
  assert.equal(formatDay('soon', 'en-US'), 'soon');
});

test('times and filter days follow the time zone of the computer, also when it changes', () => {
  const was = process.env.TZ;
  const at = new Date(Date.UTC(2026, 5, 16, 1, 5));
  const us = { locale: 'en-US' };
  try {
    for (const [zone, words] of [['America/New_York', '9:05 PM'], ['America/Los_Angeles', '6:05 PM'], ['Asia/Tokyo', '10:05 AM']]) {
      process.env.TZ = zone;
      assert.equal(formatWhen(at, at, us), `today at ${words}`, zone);
      assert.equal(formatDay('2026-06-15', 'en-US'), 'June 15, 2026', zone);
    }
  } finally {
    if (was === undefined) delete process.env.TZ; else process.env.TZ = was;
  }
});

test('a sentence that ends with a time has one full stop', () => {
  assert.equal(fullStop('Messy was tidied today at 2:02 PM'), 'Messy was tidied today at 2:02 PM.');
  const at = new Date(2026, 11, 24, 17, 28);
  assert.equal(fullStop(`Messy was tidied ${formatWhen(at, at, { locale: 'en-CA' })}`), 'Messy was tidied today at 5:28 p.m.');
  assert.match(readFileSync(new URL('../src/views/TidyView.tsx', import.meta.url), 'utf8'), /fullStop\(`\$\{name\} was tidied \$\{planner\.tidiedWhen\}`\)/);
});

test('the time left while moving', () => {
  // Nothing in the first 5 seconds, and nothing when 10 seconds or less are left
  assert.equal(formatTimeLeft(300, 4), null);
  assert.equal(formatTimeLeft(10, 30), null);
  // Below a minute, to 10 seconds
  assert.equal(formatTimeLeft(11, 6), 'About 10 seconds left');
  assert.equal(formatTimeLeft(24, 6), 'About 20 seconds left');
  assert.equal(formatTimeLeft(56, 6), 'About 1 minute left');
  // Below an hour, to minutes
  assert.equal(formatTimeLeft(89, 6), 'About 1 minute left');
  assert.equal(formatTimeLeft(170, 6), 'About 3 minutes left');
  assert.equal(formatTimeLeft(3599, 6), 'About 59 minutes left');
  assert.equal(formatTimeLeft(3600, 6), 'More than an hour left');
});

test('lists are joined with "and"', () => {
  assert.equal(joinAnd([]), '');
  assert.equal(joinAnd(['a']), 'a');
  assert.equal(joinAnd(['a', 'b']), 'a and b');
  assert.equal(joinAnd(['a', 'b', 'c']), 'a, b and c');
  // The reasons a file did not move are whole clauses, so a comma keeps the last two apart
  assert.equal(joinAnd(['a', 'b', 'c'], true), 'a, b, and c');
  assert.equal(joinAnd(['a', 'b'], true), 'a and b');
  assert.equal(sentence('changed after 1 December 2026'), 'Changed after 1 December 2026');
});

test('the name offered for a receipt', () => {
  assert.equal(receiptName(new Date(2026, 11, 4, 9, 5)), 'FrostSweep receipt 2026-12-04 09-05.csv');
});
