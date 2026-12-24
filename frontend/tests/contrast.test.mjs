// Checks the colour tokens in src/index.css: every pair of section 3.2 of the design meets its
// contrast minimum in both themes, with and without more contrast, and nothing in the app removes
// the focus ring.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { extname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const FRONTEND = fileURLToPath(new URL('..', import.meta.url));
const read = file => readFileSync(join(FRONTEND, 'src', file), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const CSS = read('index.css');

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
  ['Filled line on its track', 'accent', 'track', 3],
  ['Filled line on card', 'accent', 'surface', 3],
  ['Switch and radio on, on card', 'accent', 'surface', 3],
  ['Notice bar, needs-you', 'warn', 'warn-soft', 3],
  ['Notice bar, error', 'danger', 'danger-soft', 3],
  ['Notice bar, info', 'accent', 'accent-soft', 3],
  ['Mark bars on mark tile', '#FFFFFF', 'mark', 3],
];
// Pairs a page adds to those: the messages beside and under the fields of a rule being edited.
const PAGE_PAIRS = [
  ['Needs-you text on the rule being edited', 'warn', 'accent-soft', 4.5],
  ['Error text on the rule being edited', 'danger', 'accent-soft', 4.5],
];

/** The custom properties set in the declarations `text`. */
function props(text) {
  return Object.fromEntries([...text.matchAll(/--([\w-]+)\s*:\s*([^;]+);/g)].map(d => [d[1], d[2].trim()]));
}

/** Every rule whose selector is exactly `selector`: its custom properties and its position. */
function rules(selector) {
  return [...CSS.matchAll(/([^{};]+)\{([^{}]*)\}/g)]
    .filter(m => m[1].trim() === selector)
    .map(m => ({ props: props(m[2]), at: m.index }));
}

function rule(selector) {
  const [first] = rules(selector);
  assert.ok(first, `index.css has no rule for ${selector}`);
  return first;
}

/** The tokens with each var(--x) replaced by the value of x in the same tokens. */
function resolved(tokens) {
  const value = (name, seen) => {
    const ref = /^var\(--([\w-]+)\)$/.exec(tokens[name] ?? '');
    if (!ref) return tokens[name];
    assert.ok(!seen.includes(ref[1]), `--${name} refers back to itself`);
    return value(ref[1], [...seen, ref[1]]);
  };
  return Object.fromEntries(Object.keys(tokens).map(name => [name, value(name, [name])]));
}

const light = rule(':root, [data-theme=light]');
const dark = rule('[data-theme=dark]');
// The tokens set on the root beside the themes, such as the track of a line. The themes are on the
// root too, so there these take the values of the theme.
const BESIDE = Object.assign({}, ...rules(':root').map(r => r.props));
// More contrast is set on an element under the root: what it sets takes the values of the theme,
// and a token it leaves out keeps the value it had on the root.
const MORE = /@media \(prefers-contrast: more\)\s*\{\s*([^{}]+?)\s*\{([^{}]*)\}\s*\}/.exec(CSS);
assert.ok(MORE, 'index.css has a prefers-contrast: more block with one rule');
const more = tokens => resolved({ ...tokens, ...props(MORE[2]) });

// The dark rule sits on the same element as :root, so a token it leaves out keeps its light value.
const LIGHT = resolved({ ...light.props, ...BESIDE });
const DARK = resolved({ ...light.props, ...dark.props, ...BESIDE });
const THEMES = {
  light: LIGHT,
  dark: DARK,
  'light, more contrast': more(LIGHT),
  'dark, more contrast': more(DARK),
};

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

for (const theme of Object.keys(THEMES)) {
  test(`every token is set in the ${theme} theme`, () => {
    for (const name of [...TOKENS, 'track']) colour(theme, name);
    assert.ok(THEMES[theme].scrim, `${theme} --scrim`);
  });

  test(`every pair meets its minimum in the ${theme} theme`, () => {
    const low = [...PAIRS, ...PAGE_PAIRS]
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
  // data-theme is set on the root, so a rule on the body reaches both themes.
  assert.equal(MORE[1], 'body');
  for (const theme of ['light', 'dark']) {
    const high = THEMES[`${theme}, more contrast`];
    assert.equal(high.line, THEMES[theme].edge, `${theme} --line`);
    assert.equal(high['text-2'], THEMES[theme].text, `${theme} --text-2`);
  }
});

// On the control edge, the accent of a filled line would be under 2:1 with more contrast.
test('the track of a line and the ring of the spinner keep the line colour of the theme', () => {
  for (const theme of ['light', 'dark']) {
    assert.equal(THEMES[theme].track, THEMES[theme].line, `${theme} --track`);
    assert.equal(THEMES[`${theme}, more contrast`].track, THEMES[theme].line, `${theme} --track, more contrast`);
  }
  const app = read('App.css');
  assert.match(app, /\.line \{[^}]*background: var\(--track\);/);
  assert.match(app, /\.spin, \.spin-wait \{[^}]*border: 2px solid var\(--track\);/);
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

test('the one ring that is not seen is of the input in the File types field, which has the ring itself', () => {
  const app = readFileSync(join(FRONTEND, 'src', 'App.css'), 'utf8');
  const unseen = sources(join(FRONTEND, 'src')).flatMap(f => readFileSync(f, 'utf8').match(/.*outline-color:\s*(?:transparent|Canvas)\b.*/g) ?? []);
  assert.equal(unseen.length, 2, unseen.join('\n'));
  for (const rule of unseen) assert.match(rule, /^\s*\.tagfield > input:focus-visible \{/);
  assert.match(app, /\.tagfield:has\(> input:focus-visible\) \{ outline: 2px solid var\(--focus\); outline-offset: 2px; \}/);
  assert.match(app, /\.tagfield:has\(> input:focus-visible\) \{ outline-color: Highlight; \}/);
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
