// Run with: npm test
// The Duplicates page: its words, its order, and that nothing on it can delete a file. Vite reads the
// components and React writes them as text, so this needs no browser.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';
import {
  copiesFootnote, copiesTitle, copySets, lookedAt, notShown, reportWords, setLine, showLabel, unreadNotice,
} from '../src/lib/copies.ts';
import { leftAloneList } from '../src/lib/plan.ts';

const load = {};
let vite;
before(async () => {
  vite = await createServer({
    root: fileURLToPath(new URL('..', import.meta.url)), appType: 'custom', logLevel: 'error',
    // A cache of its own: the test files run at the same time, and would replace each other's
    cacheDir: 'node_modules/.vite/test-duplicates',
    server: { middlewareMode: true, hmr: false, ws: false, watch: null }, optimizeDeps: { noDiscovery: true },
  });
  load.DuplicatesView = (await vite.ssrLoadModule('/src/views/DuplicatesView.tsx')).default;
});
after(() => vite?.close());

const MB = 1024 * 1024;
const IN = 'C:\\Users\\you\\Downloads';
// sets: [[size, path, path, ...], ...], the paths below IN
function reportOf(sets, over = {}) {
  const full = sets.map(([size, ...paths]) => [size, paths.map(p => `${IN}\\${p}`)]);
  return {
    left_alone: { counts: {}, items: [], total: 0 },
    name_duplicates: { 'same-name.txt': [`${IN}\\same-name.txt`, `${IN}\\old\\same-name.txt`] },
    content_duplicates: Object.fromEntries(full.map(([, paths], i) => [`md5-${i}`, paths])),
    files: Object.fromEntries(full.flatMap(([size, paths]) => paths.map(p => [p, { size, modified: 1 }]))),
    unreadable: [],
    summary: {
      content_dupe_files: full.reduce((n, [, p]) => n + p.length, 0), content_dupe_groups: full.length, files_checked: 265,
      wasted_bytes: full.reduce((n, [size, p]) => n + size * (p.length - 1), 0),
    },
    ...over,
  };
}
const REPORT = reportOf([
  [1.2 * MB, 'report.pdf', 'report (2).pdf'],
  [93 * MB, 'setup-3.2 (1).exe', 'Installers\\setup-3.2.exe', 'old\\setup-3.2.exe'],
]);
const draw = (report, over = {}) => renderToStaticMarkup(createElement(load.DuplicatesView, {
  notice: null, status: null, locked: false, looking: false, folder: IN, recursive: true, onRecursiveChange() {},
  onChooseFolder() {}, onFind() {}, platform: 'win32', onShow: async () => null, onCopyPath: async () => '',
  found: report && { report, folder: IN, recursive: true }, ...over,
}));
const count = (html, pattern) => (html.match(pattern) ?? []).length;

test('the total counts files, and the words follow how many there are', () => {
  const title = (...sets) => copiesTitle(copySets(reportOf(sets)), reportOf(sets).summary.wasted_bytes, 'en-US');
  assert.equal(title([MB, 'a', 'b'], [2 * MB, 'c', 'd', 'e']), '2 files have exact copies. The extra copies use 5.0 MB.');
  assert.equal(title([MB, 'a', 'b', 'c']), '1 file has exact copies. The extra copies use 2.0 MB.');
  assert.equal(title([MB, 'a', 'b']), '1 file has an exact copy. The extra copy uses 1.0 MB.');
  assert.equal(lookedAt(1204, true, 'en-US'), 'Looked at 1,204 items, including subfolders.');
  assert.equal(lookedAt(1, false), 'Looked at 1 item, not including subfolders.');
});

test('the set that uses the most space comes first, under the name without a number', () => {
  const sets = copySets(REPORT);
  assert.deepEqual(sets.map(s => s.name), ['setup-3.2.exe', 'report.pdf']);
  assert.equal(setLine(sets[0], 'en-US'), '3 copies · 2 extra copies use 186 MB');
  assert.equal(setLine(sets[1], 'en-US'), '2 copies · 1 extra copy uses 1.2 MB');
});

test('an older file service that sends no sizes still gets a report', () => {
  const old = { ...REPORT, files: undefined, unreadable: undefined, summary: { content_dupe_files: 5, content_dupe_groups: 2 } };
  assert.equal(reportWords(old, IN), '2 files have exact copies.');
  assert.equal(setLine(copySets(old)[0]), '2 copies');
  const html = draw(old);
  assert.equal(count(html, />Show in folder</g), 5);
  assert.doesNotMatch(html, /NaN|undefined/);
});

test('every place of every copy is listed from the folder, each with a button of its own name', () => {
  const html = draw(REPORT);
  assert.match(html, /<div role="status"[^>]*><h2[^>]*>2 files have exact copies\. <span>The extra copies use 187 MB\.<\/span><\/h2>/);
  for (const place of ['setup-3.2 (1).exe', 'Installers\\setup-3.2.exe', 'old\\setup-3.2.exe', 'report.pdf', 'report (2).pdf']) {
    assert.ok(html.includes(`>Downloads\\${place}</span>`), place);
    assert.ok(html.includes(`aria-label="Show in folder: Downloads\\${place}"`), place);
  }
  assert.doesNotMatch(html, /same-name/, 'files that only share a name are not copies');
  assert.match(html, /Largest first\. To remove a copy, use Show in folder and delete it there\./);
});

test('when there are none, the page says what it looked at', () => {
  const html = draw(reportOf([]));
  assert.match(html, /<div role="status"[^>]*>.*No copies found in Downloads\..*Looked at 265 items, including subfolders\./);
  assert.doesNotMatch(html, /Largest first|Show in folder/);
});

test('while it looks, the same region says so, and no old report shows', () => {
  const html = draw(REPORT, { looking: true, locked: true });
  assert.match(html, /<div role="status"[^>]*>.*Looking for copies in Downloads…/);
  assert.doesNotMatch(html, /setup-3\.2|exact copies\. The/);
  assert.match(draw(null), /<div role="status"[^>]*><\/div>/, 'the region is there before there is anything to say');
});

test('while it looks, how far it is shows beside Stop, and is not read out again and again', () => {
  const html = draw(null, { looking: true, locked: true, count: 'Compared 12 of 40 files so far.' });
  const region = /<div role="status"[^>]*>(.*?)<\/div>/.exec(html)[1];
  assert.doesNotMatch(region, /Compared/);
  assert.match(html, /Compared 12 of 40 files so far\./);
  assert.match(html, /<button id="stop-copies"(?![^>]*disabled)[^>]*>.*Stop<\/button>/);
  assert.doesNotMatch(draw(REPORT), /stop-copies/);
});

test('what was left alone is counted and can be listed', () => {
  const left_alone = {
    counts: { project: 1, link: 1 }, total: 2,
    items: [{ path: `${IN}\\site`, reason: 'project', kind: 'folder', detail: '.git' }, { path: `${IN}\\a.lnk`, reason: 'link', kind: 'file', detail: '' }],
  };
  assert.match(draw({ ...REPORT, left_alone }), /Left alone, so not compared: (<!-- -->)?1 project folder and 1 shortcut/);
  assert.deepEqual(leftAloneList(IN, left_alone), ['site: project folder, holds .git', 'a.lnk: shortcut']);
});

test('files that could not be read are counted and can be listed', () => {
  assert.equal(unreadNotice(0), null);
  const report = reportOf([], { unreadable: [`${IN}\\open.docx`, `${IN}\\locked.zip`] });
  const html = draw(report);
  assert.match(html, /2 files could not be read\./);
  assert.match(html, /<button[^>]*aria-expanded="false"[^>]*>Show which files</);
  assert.equal(reportWords(report, IN), 'No copies found in Downloads. 2 files could not be read.');
  assert.match(unreadNotice(1).text, /^It may be .* If it has copies/);
});

test('long lists show 200 at a time, both of files and of the copies of one file', () => {
  const many = draw(reportOf(Array.from({ length: 450 }, (_, i) => [1000 - i, `f${i}-a`, `f${i}-b`])));
  assert.equal(count(many, /<h3/g), 200);
  assert.match(many, /Showing 200 of 450 files\. <button[^>]*>Show 200 more</);
  const wide = draw(reportOf([[5, ...Array.from({ length: 230 }, (_, i) => `c${i}`)]]));
  assert.equal(count(wide, />Show in folder</g), 200);
  assert.match(wide, /Showing 200 of 230 copies\. <button[^>]*>Show 30 more</);
});

test('a browser cannot show a file in its folder, so there the path is copied', () => {
  const html = draw(REPORT, { onShow: null });
  assert.doesNotMatch(html, /Show in folder/);
  assert.equal(count(html, />Copy path</g), 5);
  assert.equal(showLabel('darwin'), 'Show in Finder');
  assert.match(copiesFootnote('darwin', true, 5), /use Show in Finder and delete it there/);
  assert.match(draw(REPORT, { platform: 'darwin' }), /aria-label="Show in Finder: /);
});

test('a file that is not shown says why, and where it is when it is still there', () => {
  assert.equal(notShown('gone', `${IN}\\a.txt`), 'a.txt is no longer there. Look for copies again to see what is there now.');
  assert.ok(notShown('cannot', '\\\\server\\share\\a.txt').endsWith('\\\\server\\share\\a.txt'));
});

test('nothing on the page can delete or move a file', () => {
  const html = draw(reportOf([[MB, 'a', 'b']], { unreadable: [`${IN}\\c`] }));
  const buttons = [...html.matchAll(/<button[^>]*>(.*?)<\/button>/g)].map(m => m[1].replace(/<[^>]*>/g, '').trim());
  assert.deepEqual([...new Set(buttons)], ['Look for copies', 'Show which files', 'Show in folder']);
  // Its parts talk to the page through the handlers above only: never to the file service or the desktop app.
  const src = new URL('../src/', import.meta.url);
  const files = ['views/DuplicatesView.tsx', ...readdirSync(new URL('components/duplicates/', src)).map(f => `components/duplicates/${f}`)];
  for (const file of files) assert.doesNotMatch(readFileSync(new URL(file, src), 'utf8'), /api\/client|electronAPI|fetch\(/, file);
});

test('a report about another folder, or from before files moved, is never on the page', () => {
  const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
  assert.match(app, /found=\{copies\?\.folder === folder \? copies : null\}/);
  assert.match(app, /const lookAt = \(path: string\) => \{\s*clearProblem\(\);\s*setCopies\(null\);/);
  assert.match(app, /if \(moved > 0\) setCopies\(null\);/);
  assert.match(app, /if \(came\?\.changed\) setCopies\(null\);/);
});
