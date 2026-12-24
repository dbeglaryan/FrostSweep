// Checks the colour tokens in src/index.css: every pair of section 3.2 of the design meets its
// contrast minimum in both themes, and nothing in the app removes the focus ring.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { extname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const FRONTEND = fileURLToPath(new URL('..', import.meta.url));
const CSS = readFileSync(join(FRONTEND, 'src', 'index.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

const TOKENS = ['bg', 'surface', 'raised', 'line', 'edge', 'text', 'text-2', 'accent', 'accent-hover', 'accent-soft',
  'ok', 'ok-soft', 'warn', 'warn-soft', 'danger', 'danger-hover', 'danger-soft', 'on-fill', 'focus', 'mark'];

// [what, foreground, background, minimum]. Text needs 4.5; borders, the focus ring and shapes need 3.
const PAIRS = [
  ['Body text on window', 'text', 'bg', 4.5],
  ['Body text on card', 'text', 'surface', 4.5],
  ['Body text on hovered row', 'text', 'raised', 4.5],
  ['Body text on selected nav item', 'text', 'accent-soft', 4.5],
  ['Body text on needs-you notice', 'text', 'warn-soft', 4.5],
  ['Body text on error notice', 'text', 'danger-soft', 4.5],
  ['Body text on done notice', 'text', 'ok-soft', 4.5],
  ['Secondary text on window', 'text-2', 'bg', 4.5],
  ['Secondary text on card', 'text-2', 'surface', 4.5],
  ['Secondary text on hovered row', 'text-2', 'raised', 4.5],
  ['Secondary text on selected nav item', 'text-2', 'accent-soft', 4.5],
  ['Secondary text on needs-you notice', 'text-2', 'warn-soft', 4.5],
  ['Secondary text on error notice', 'text-2', 'danger-soft', 4.5],
  ['Link on window', 'accent', 'bg', 4.5],
  ['Link on card', 'accent', 'surface', 4.5],
  ['Link on hovered row', 'accent', 'raised', 4.5],
  ['Link on info notice', 'accent', 'accent-soft', 4.5],
  ['Main button label', 'on-fill', 'accent', 4.5],
  ['Main button label, hover', 'on-fill', 'accent-hover', 4.5],
  ['Final delete button label', 'on-fill', 'danger', 4.5],
  ['Final delete button label, hover', 'on-fill', 'danger-hover', 4.5],
  ['Done text on card', 'ok', 'surface', 4.5],
  ['Done text on done notice', 'ok', 'ok-soft', 4.5],
  ['Needs-you text on card', 'warn', 'surface', 4.5],
  ['Needs-you text on its notice', 'warn', 'warn-soft', 4.5],
  ['Error text on card', 'danger', 'surface', 4.5],
  ['Error text on window', 'danger', 'bg', 4.5],
  ['Error text on its notice', 'danger', 'danger-soft', 4.5],
  ['Control border on card', 'edge', 'surface', 3],
  ['Control border on window', 'edge', 'bg', 3],
  ['Control border on hovered row', 'edge', 'raised', 3],
  ['Focus ring on window', 'focus', 'bg', 3],
  ['Focus ring on card', 'focus', 'surface', 3],
  ['Focus ring on selected nav item', 'focus', 'accent-soft', 3],
  ['Filled line on its track', 'accent', 'line', 3],
  ['Filled line on card', 'accent', 'surface', 3],
  ['Switch and radio on, on card', 'accent', 'surface', 3],
  ['Notice bar, needs-you', 'warn', 'warn-soft', 3],
  ['Notice bar, error', 'danger', 'danger-soft', 3],
  ['Notice bar, info', 'accent', 'accent-soft', 3],
  ['Mark bars on mark tile', '#FFFFFF', 'mark', 3],
];

/** The custom properties set by the rule whose selector is exactly `selector`, with its position. */
function rule(selector) {
  for (const m of CSS.matchAll(/([^{};]+)\{([^{}]*)\}/g)) {
    if (m[1].trim() !== selector) continue;
    const props = Object.fromEntries([...m[2].matchAll(/--([\w-]+)\s*:\s*([^;]+);/g)].map(d => [d[1], d[2].trim()]));
    return { props, at: m.index };
  }
  assert.fail(`index.css has no rule for ${selector}`);
}

const light = rule(':root, [data-theme=light]');
const dark = rule('[data-theme=dark]');
// The dark rule sits on the same element as :root, so a token it leaves out keeps its light value.
const THEMES = { light: light.props, dark: { ...light.props, ...dark.props } };

function luminance(hex) {
  const n = parseInt(hex.slice(1), 16);
  const [r, g, b] = [n >> 16, (n >> 8) & 255, n & 255].map(v => {
    const c = v / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function ratio(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

function colour(theme, name) {
  const value = name.startsWith('#') ? name : THEMES[theme][name];
  assert.match(value ?? '', /^#[0-9a-f]{6}$/i, `${theme} --${name} must be a six-digit hex colour`);
  return value;
}

test('the list holds all 41 pairs of the design', () => {
  assert.equal(PAIRS.length, 41);
  assert.equal(new Set(PAIRS.map(p => p[0])).size, 41);
});

for (const theme of ['light', 'dark']) {
  test(`every token is set in the ${theme} theme`, () => {
    for (const name of TOKENS) colour(theme, name);
    assert.ok(THEMES[theme].scrim, `${theme} --scrim`);
  });

  test(`every pair meets its minimum in the ${theme} theme`, () => {
    const low = PAIRS
      .map(([what, fg, bg, min]) => ({ what, min, got: ratio(colour(theme, fg), colour(theme, bg)) }))
      .filter(p => p.got < p.min)
      .map(p => `${p.what}: ${p.got.toFixed(2)} < ${p.min}`);
    assert.deepEqual(low, []);
  });
}

test('the two themes really differ, and dark comes after light so it wins on the same element', () => {
  assert.ok(dark.at > light.at);
  assert.notEqual(THEMES.dark.bg, THEMES.light.bg);
  assert.notEqual(THEMES.dark.text, THEMES.light.text);
});

test('Tailwind gets every colour token through @theme inline, and dark: follows data-theme', () => {
  const block = CSS.match(/@theme inline\s*\{([^}]*)\}/);
  assert.ok(block, '@theme inline block');
  for (const name of TOKENS) {
    assert.match(block[1], new RegExp(`--color-${name}:\\s*var\\(--${name}\\);`), `--color-${name}`);
  }
  assert.match(CSS, /@custom-variant dark \(&:where\(\[data-theme=dark\], \[data-theme=dark\] \*\)\);/);
});

test('more contrast uses the control edge for dividers and the main text for secondary text', () => {
  const more = CSS.match(/@media \(prefers-contrast: more\)\s*\{([\s\S]*?\})\s*\}/);
  assert.ok(more, 'a prefers-contrast: more block');
  assert.match(more[1], /--line:\s*var\(--edge\);/);
  assert.match(more[1], /--text-2:\s*var\(--text\);/);
  assert.match(more[1], /\[data-theme=dark\]/, 'it must also reach the dark theme');
});

test('reduced motion turns off transitions and animations', () => {
  const reduce = CSS.match(/@media \(prefers-reduced-motion: reduce\)\s*\{([\s\S]*?\})\s*\}/);
  assert.ok(reduce, 'a prefers-reduced-motion block');
  assert.match(reduce[1], /transition:\s*none\s*!important/);
  assert.match(reduce[1], /animation:\s*none\s*!important/);
});

test('the focus ring is 2 px in the focus colour with a 2 px gap', () => {
  assert.match(CSS, /:focus-visible\s*\{\s*outline:\s*2px solid var\(--focus\);\s*outline-offset:\s*2px;/);
});

// Removing the outline hides where the keyboard is. Section 8.2 of the design bans it everywhere.
const NO_RING = [
  /outline\s*:\s*(none|0)\b/i,
  /outline-style\s*:\s*none/i,
  /outline-width\s*:\s*0\b/i,
  /(?<![\w-])outline-(none|0|hidden)(?![\w-])/,
];

function sources(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap(e => {
    const full = join(dir, e.name);
    if (e.isDirectory()) return sources(full);
    return ['.css', '.ts', '.tsx', '.js', '.mjs', '.html'].includes(extname(e.name)) ? [full] : [];
  });
}

test('nothing removes the focus ring', () => {
  const files = [
    ...sources(join(FRONTEND, 'src')),
    ...sources(join(FRONTEND, 'public')),
    join(FRONTEND, 'index.html'),
    ...sources(join(FRONTEND, '..', 'electron')).filter(f => !f.includes(`${join('electron', 'dist')}`)),
  ];
  assert.ok(files.length > 20, `only ${files.length} files found`);
  const found = files.flatMap(f => {
    const text = readFileSync(f, 'utf8');
    return NO_RING.filter(re => re.test(text)).map(re => `${relative(FRONTEND, f)}: ${re}`);
  });
  assert.deepEqual(found, []);
});

test('the check for a removed focus ring finds each way of writing it', () => {
  for (const sample of ['a{outline:none}', 'a { outline: 0; }', 'outline-style: none', 'className="outline-none"',
    'class="focus:outline-hidden"', 'outline-width: 0;']) {
    assert.ok(NO_RING.some(re => re.test(sample)), sample);
  }
  for (const sample of ['outline: 2px solid var(--focus)', 'outline-offset: 2px', 'outline-color: Highlight']) {
    assert.ok(!NO_RING.some(re => re.test(sample)), sample);
  }
});
