// Run with: npm test
// The plan dialog as it reaches the page. Vite, which builds the app, reads the components, and React
// writes them as text, so this needs no browser. It checks what the words alone cannot: which rows
// are drawn, which go under another, and that a closed group has none.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';

let vite;
let PlanDialog;
before(async () => {
  vite = await createServer({
    root: fileURLToPath(new URL('..', import.meta.url)), appType: 'custom', logLevel: 'error',
    // A cache of its own: the test files run at the same time, and would replace each other's
    cacheDir: 'node_modules/.vite/test-plan-view',
    server: { middlewareMode: true, hmr: false, ws: false, watch: null }, optimizeDeps: { noDiscovery: true },
  });
  PlanDialog = (await vite.ssrLoadModule('/src/components/PlanDialog.tsx')).default;
});
after(() => vite?.close());

const IN = 'C:\\in';
const move = (name, over = {}) => ({
  source: `${IN}\\${name}`, target: `C:\\out\\Images\\${name}`, category: 'images', size: 1, renamed: false, ...over,
});
const draw = plan => renderToStaticMarkup(createElement(PlanDialog, {
  plan: {
    plan_id: 'p', folder: IN, total: plan.items.length, total_size_bytes: 1, filtered_out: 0, skipped: [],
    left_alone: { counts: {}, items: [], total: 0 }, ...plan,
  },
  recursive: true, filterText: '', computer: 'this PC', mac: false, onApprove() {}, onCancel() {}, onEditRule() {}, onAddRule() {},
}));
const bodyRows = html => [...html.matchAll(/<tr tabindex="-1"[^>]*>.*?<\/tr>/g)].map(m => m[0]);

test('a file kept together is a row under its file, with no details of its own', () => {
  const unit = role => ({ unit: { family: `${IN}\\sub\\1.heic`, role, kind: 'live_photo' }, leaves_sync: 'OneDrive' });
  const html = draw({ items: [move('sub\\1.heic', unit('leader')), move('sub\\1.mov', unit('follower')), move('x.jpg')] });
  const [photo, video, other] = bodyRows(html);
  assert.match(photo, /sub\\1\.heic.*Leaves OneDrive.*Live Photo, kept together/);
  assert.match(video, /class="child".*>1\.mov</);
  assert.doesNotMatch(video, /OneDrive|Live Photo/);
  assert.doesNotMatch(photo + other, /class="child"/);
  assert.match(html, /Kept together: 1 Live Photo\./);
});

test('a name that would show a false type shows the mark that does it', () => {
  const html = draw({ items: [move('holiday\u202Egpj.exe', { renamed: true })] });
  assert.match(html, /holiday\uFFFDgpj\.exe/);
  assert.doesNotMatch(html, /\u202E/);
});

test('the notices come before the facts, with the link to the rule', () => {
  const html = draw({ items: [move('a.jpg', { leaves_sync: 'OneDrive', cross_drive: 'D:' })] });
  const places = ['1 file would leave OneDrive.', 'Change where Images go', '1 image goes to another drive.', 'Nothing has moved yet.']
    .map(words => html.indexOf(words));
  assert.ok(places.every(p => p > 0), String(places));
  assert.deepEqual(places, places.toSorted((a, b) => a - b));
  const plain = draw({ items: [move('a.jpg')] });
  assert.doesNotMatch(plain, /class="fr-notice|class="notices|Kept together/);
});

test('a closed group has no rows on the page, and an open one its first 200', () => {
  const items = [
    ...Array.from({ length: 300 }, (_, i) => move(`${i}.jpg`)),
    ...Array.from({ length: 250 }, (_, i) => move(`${i}.pdf`, { target: `C:\\out\\Documents\\${i}.pdf`, category: 'documents' })),
  ];
  const html = draw({ items });
  assert.equal(bodyRows(html).length, 200);
  assert.doesNotMatch(html, /\.pdf/);
  // The header of a group is one button, and the words in it stay apart when they are read out
  const heads = [...html.matchAll(/<h3><button[^>]*aria-expanded="(true|false)"[^>]*>(.*?)<\/button><\/h3>/g)]
    .map(m => [m[1], m[2].replace(/<[^>]*>/g, '')]);
  assert.deepEqual(heads, [['true', 'Images to C:\\out\\Images 300 files 300 bytes'], ['false', 'Documents to C:\\out\\Documents 250 files 250 bytes']]);
});

test('"Add a rule" and "Edit rules" each do what they say', async () => {
  const { default: StayGroup } = await vite.ssrLoadModule('/src/components/plan/StayGroup.tsx');
  const row = kind => ({ key: kind, kind, label: '1', why: '', examples: '', list: [] });
  // The buttons by their words, with what each calls
  const buttons = node => (Array.isArray(node) ? node.flatMap(buttons)
    : !node?.props ? [] : node.type === 'button' ? [[node.props.children, node.props.onClick]] : buttons(node.props.children));
  const add = () => {};
  const edit = () => {};
  const group = StayGroup({ id: 's', rows: [row('no_rule'), row('no_destination')], count: 2, open: true, onToggle() {}, buttonRef: null,
    onAddRule: add, onEditRules: edit });
  assert.deepEqual(buttons(group), [['Add a rule', add], ['Edit rules', edit]]);
  const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
  // The plan closes before Rules opens, as Rules is behind it.
  assert.match(app, /onAddRule=\{\(\) => \{ closePlan\(\); chooseView\('rules'\); addRule\(\); \}\}/);
  assert.match(app, /onEditRule=\{rule => \{ closePlan\(\); editRule\(rule\); \}\}/);
});

test('the plan opens at its top, though Cancel at its end has the focus', () => {
  const dialog = readFileSync(new URL('../src/components/PlanDialog.tsx', import.meta.url), 'utf8');
  assert.match(dialog, /const opens = phase === 'review' \|\| phase === 'moving';\s*dialogRef[^\n]*\[data-first\]'\)\?\.focus\(\{ preventScroll: opens \}\);\s*if \(opens\) dialogRef\.current\?\.scrollTo\(0, 0\);/);
  assert.match(draw({ items: [move('a.jpg')] }), /<button[^>]*data-first[^>]*>Cancel</);
});

test('where files were downloaded from is asked for this plan only, and not once it closes', () => {
  const dialog = readFileSync(new URL('../src/components/plan/ReviewView.tsx', import.meta.url), 'utf8');
  assert.match(dialog, /createOrigins\(sources => getOrigins\(plan\.plan_id, sources\)\)/);
  assert.match(dialog, /origins\.start\(\);\s*return \(\) => origins\.stop\(\);/);
});
