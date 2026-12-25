// Checks the look: every colour comes from the Frost values, which src/frost/test.mjs measures in both
// themes with and without more contrast, the styles load in the order Frost needs, and nothing in the
// app removes the focus ring.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { extname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const FRONTEND = fileURLToPath(new URL('..', import.meta.url));
const FROST = join(FRONTEND, 'src', 'frost');
const read = file => readFileSync(join(FRONTEND, 'src', file), 'utf8').replace(/\r\n/g, '\n').replace(/\/\*[\s\S]*?\*\//g, '');
const CSS = read('index.css');
const APP = read('App.css');
const TOKENS = read('frost/frost-tokens.css');

function sources(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap(e => {
    const full = join(dir, e.name);
    if (e.isDirectory()) return full === FROST ? [] : sources(full);
    return ['.css', '.ts', '.tsx', '.js', '.mjs', '.html'].includes(extname(e.name)) ? [full] : [];
  });
}
const OWN = [...sources(join(FRONTEND, 'src')), ...sources(join(FRONTEND, 'public')), join(FRONTEND, 'index.html')];

test('the styles load in the order Frost needs, and only from the app itself', () => {
  assert.deepEqual([...CSS.matchAll(/@import "([^"]+)";/g)].map(m => m[1]),
    ['./frost/frost-tailwind.css', 'tailwindcss', './frost/frost-tokens.css', './frost/frost.css']);
  const order = '@layer theme, base, frost, components, utilities;';
  assert.ok(read('frost/frost-tailwind.css').includes(order));
  assert.ok(APP.trimStart().startsWith(order), 'the same order, should App.css load first');
  // A rule outside a layer would win over every Frost part
  assert.match(APP.trim().slice(order.length).trim(), /^@layer components \{[\s\S]*\n\}$/);
});

test('the page names its program and takes the Frost base styles', () => {
  const html = readFileSync(join(FRONTEND, 'index.html'), 'utf8');
  assert.match(html, /<html lang="en" data-theme="system" data-app="sweep">/);
  assert.match(html, /<body class="fr">/);
});

/** The files that decide how the page looks. frost has the colours, so it is not one of them. */
const LOOK = OWN.filter(f => ['.css', '.ts', '.tsx', '.html'].includes(extname(f)));
const inLook = pattern => LOOK.flatMap(f => (readFileSync(f, 'utf8').match(pattern) ?? []).map(found => `${relative(FRONTEND, f)}: ${found}`));

const COLOUR = /#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})\b(?!-)|\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch)\(/gi;
// The names of the colours, sizes and times from before Frost. In CSS a Frost name starts with --fr-.
const OLD_NAME = /(?<![\w-])--(?:bg|surface|raised|line|edge|text|text-2|accent|accent-soft|on-accent|ok|warn|danger|focus|t-fast|t-slow)(?![\w-])|\b(?:bg|text|border|ring|fill|stroke)-(?:bg|surface|raised)\b/g;
// Tailwind brings colours, sizes, corners and shadows of its own. Frost has fewer, under other names.
const TAILWIND = /(?<![\w-])(?:text-(?:xs|sm|base|lg|xl|\dxl)|rounded(?:-(?:xs|sm|md|lg|xl|\dxl|full))?|shadow(?:-(?:xs|sm|md|lg|xl|\dxl))?|font-(?:normal|semibold|bold)|(?:bg|text|border)-(?:white|black|[a-z]+-\d{2,3}))(?=["'\s`])/g;

test('the app has no colour of its own, and no name from before Frost comes back', () => {
  assert.ok(LOOK.length > 40, `only ${LOOK.length} files found`);
  assert.deepEqual(inLook(COLOUR), []);
  assert.deepEqual(inLook(OLD_NAME), []);
  const classes = LOOK.filter(f => f.endsWith('.tsx'))
    .flatMap(f => [...readFileSync(f, 'utf8').matchAll(/className=(?:"[^"]*"|\{[^}]*\})/g)].flatMap(m => m[0].match(TAILWIND) ?? []).map(c => `${relative(FRONTEND, f)}: ${c}`));
  assert.deepEqual(classes, []);
});

test('the check for colours and old names finds each way of writing them', () => {
  for (const sample of ['color: #fff;', '#0a0B0c', '"#12345678"', 'rgb(0 0 0)', 'rgba(1,2,3,.4)', 'oklch(50% 0 0)']) assert.match(sample, new RegExp(COLOUR, 'i'), sample);
  for (const sample of ['var(--surface)', '--accent: red', 'var(--text-2)', 'class="bg-surface"']) assert.match(sample, new RegExp(OLD_NAME), sample);
  for (const sample of ['"text-xs"', '"p-1 rounded-lg "', '"bg-red-500"', '"shadow"']) assert.match(sample, new RegExp(TAILWIND), sample);
  for (const sample of ['var(--fr-accent)', '--fr-text-2', 'var(--tools-h)', 'text-text-2', '#look-through', 'href="#main"']) {
    for (const re of [COLOUR, OLD_NAME, TAILWIND]) assert.doesNotMatch(sample, new RegExp(re, 'i'), sample);
  }
});

test('sizes, corners, shadows and times are Frost values', () => {
  const own = [...APP.matchAll(/(?<![\w-])(font-size|line-height|font-weight|border(?:-[a-z]+)*-radius|box-shadow|transition|animation):\s*([^;}]+)/g)]
    .map(m => [m[1], m[2].replace(/var\(--fr-[\w-]+\)/g, '')]);
  assert.ok(own.length > 40);
  // What is left is the names of what changes, zero, the same as around it, and one pixel less for a line
  for (const [name, rest] of own) assert.doesNotMatch(rest.replace(/- 1px/g, ''), /[\d.]+(?:px|r?em|m?s)\b|\b[1-9]\d{2}\b/, `${name}: ${rest}`);
});

test('every value the styles use exists', () => {
  const made = new Set([...`${TOKENS}${read('frost/frost.css')}`.matchAll(/(--fr-[\w-]+)\s*:/g)].map(m => m[1]));
  assert.doesNotMatch(CSS, /--[\w-]+\s*:/, 'index.css only loads the styles');
  // Set by the page: how high the tools and the body of the plan are, and how many rows of squares a run has
  const own = new Set(['--tools-h', '--body-h', '--rows', '--rows-narrow']);
  for (const [, name] of APP.matchAll(/var\((--[\w-]+)/g)) assert.ok(made.has(name) || own.has(name), name);
});

test('App.css styles only what the page uses, and leaves names that start with fr- to Frost', () => {
  const page = LOOK.filter(f => f.endsWith('.tsx')).map(f => readFileSync(f, 'utf8')).join('\n');
  const frost = read('frost/frost.css');
  const names = new Set([...APP.replace(/\{[^{}]*\}/g, '{}').matchAll(/\.([a-z][\w-]*)/g)].map(m => m[1]));
  assert.ok(names.size > 50);
  for (const name of names) {
    assert.match(page, new RegExp(`(?<![\\w-])${name}(?![\\w-])`), `.${name} is not used any more, so it can go`);
    if (name.startsWith('fr-')) assert.ok(frost.includes(`.${name}`), `.${name} is not a Frost part`);
  }
});

// The accent is measured against what a bar has left (rest), with more contrast too.
test('what is left of a bar, a square and the spinner are what Frost measures the accent against', () => {
  const frost = read('frost/frost.css');
  assert.match(frost, /\.fr-progress \{[^}]*background: var\(--fr-rest\);/);
  assert.match(frost, /\.fr-squares > i \{[^}]*background: var\(--fr-rest\);/);
  assert.doesNotMatch(APP, /\.fr-(?:progress|squares)\b[^{]*\{[^}]*(?:background|color):/, 'the app does not draw them in another way');
  assert.match(frost, /\.fr-busy::before[^{]*\{[^}]*border: 2px solid var\(--fr-rest\); border-top-color: var\(--fr-accent\);/);
});

test('reduced motion turns off transitions and animations', () => {
  const reduce = read('frost/frost.css').match(/@media \(prefers-reduced-motion: reduce\)\s*\{([\s\S]*?\})\s*\}/);
  assert.ok(reduce, 'a prefers-reduced-motion block');
  assert.match(reduce[1], /^\s*\*, \*::before, \*::after/, 'for everything, not only the Frost parts');
  assert.match(reduce[1], /transition:\s*none\s*!important/);
  assert.match(reduce[1], /animation:\s*none\s*!important/);
});

test('the focus ring is 2 px in the focus colour with a 2 px gap', () => {
  assert.match(read('frost/frost.css'), /:focus-visible\s*\{\s*outline:\s*2px solid var\(--fr-focus\);\s*outline-offset:\s*2px;/);
});

// Removing the outline hides where the keyboard is.
const NO_RING = [
  /outline\s*:\s*(none|0)\b/i,
  /outline-style\s*:\s*none/i,
  /outline-width\s*:\s*0\b/i,
  /(?<![\w-])outline-(none|0|hidden)(?![\w-])/,
];

test('nothing removes the focus ring', () => {
  const files = [...OWN, ...sources(join(FRONTEND, '..', 'electron')).filter(f => !f.includes(`${join('electron', 'dist')}`))];
  assert.ok(files.length > 20, `only ${files.length} files found`);
  const found = files.flatMap(f => {
    const text = readFileSync(f, 'utf8');
    return NO_RING.filter(re => re.test(text)).map(re => `${relative(FRONTEND, f)}: ${re}`);
  });
  assert.deepEqual(found, []);
  // Frost draws two rings in another place: round the whole field, and inside a highlighted menu item
  const frost = read('frost/frost.css');
  const without = [...frost.matchAll(/([^{};]+)\{([^{}]*)\}/g)].filter(m => NO_RING.some(re => re.test(m[2]))).map(m => m[1].trim());
  assert.deepEqual(without, ['.fr-field > input', '.fr-menu-item[data-highlighted]']);
  assert.match(frost, /\.fr-field:has\(> input:focus\) \{ outline: 2px solid var\(--fr-accent\);/);
  assert.match(frost, /\.fr-menu-item\[data-highlighted\] \{ outline: 0; box-shadow: inset 0 0 0 1px var\(--fr-control\);/);
});

test('no ring is painted in a colour that is not seen, and what holds a hidden choice has the ring itself', () => {
  assert.deepEqual(OWN.flatMap(f => readFileSync(f, 'utf8').match(/.*outline-color:\s*(?:transparent|Canvas)\b.*/g) ?? []), []);
  assert.match(APP, /\.fr-tab:has\(> input:focus-visible\) \{ outline: 2px solid var\(--fr-focus\); outline-offset: -2px; \}/);
});

test('the check for a removed focus ring finds each way of writing it', () => {
  for (const sample of ['a{outline:none}', 'a { outline: 0; }', 'outline-style: none', 'className="outline-none"',
    'class="focus:outline-hidden"', 'outline-width: 0;']) {
    assert.ok(NO_RING.some(re => re.test(sample)), sample);
  }
  for (const sample of ['outline: 2px solid var(--fr-focus)', 'outline-offset: 2px', 'outline-color: Highlight']) {
    assert.ok(!NO_RING.some(re => re.test(sample)), sample);
  }
});

test('the mark is the same drawing in the page, on its tab and on the starting page', () => {
  const same = (a, b) => assert.equal(readFileSync(join(FRONTEND, 'public', a), 'utf8').trim(), readFileSync(join(FROST, 'marks', b), 'utf8').trim(), a);
  same('favicon.svg', 'sweep.svg');
  same('icon.svg', 'sweep-large.svg');
});

test('the licences of the fonts and of the icons go into the packaged app', () => {
  const { build } = JSON.parse(readFileSync(join(FRONTEND, '..', 'package.json'), 'utf8'));
  const entry = build.extraResources.find(r => r.to === 'licenses');
  assert.deepEqual(entry.filter, ['OFL-*.txt']);
  const folder = join(FRONTEND, '..', entry.from);
  assert.ok(existsSync(folder));
  assert.equal(readdirSync(folder).filter(f => /^OFL-.*\.txt$/.test(f)).length, 2);
  const icons = build.extraResources.find(r => /^licenses\/.*lucide.*\.txt$/i.test(r.to));
  assert.match(readFileSync(join(FRONTEND, '..', icons.from), 'utf8'), /ISC License[\s\S]*Lucide/);
  // FrostSweep's own, and those of all that is built into it
  const own = build.extraResources.find(r => r.to === 'licenses/LICENSE-FrostSweep.txt');
  assert.match(readFileSync(join(FRONTEND, '..', own.from), 'utf8'), /Copyright \(c\) \S+ \S/);
  assert.ok(build.extraResources.some(r => r.to === 'licenses/THIRD-PARTY-NOTICES.txt'));
});

test('every package of the page is in the notices with its licence', () => {
  const { pageLicences } = createRequire(import.meta.url)('../../scripts/before-pack.js');
  const parts = pageLicences(FRONTEND);
  assert.deepEqual(parts.map(p => /^=+\n(\S+) /.exec(p)[1]), ['lucide-react', 'react', 'react-dom', 'scheduler', 'tailwindcss']);
  for (const part of parts) assert.match(part, /Copyright|ISC License/);
});
