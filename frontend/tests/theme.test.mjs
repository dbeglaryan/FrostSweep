// The theme choice: src/lib/theme.ts for the running app, and public/theme-boot.js, which applies
// the same choice before the first paint. Both run here against stand-ins for the browser.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import {
  THEME_KEY, currentPlatform, isThemeChoice, readThemeChoice, resolveTheme, setThemeChoice, startTheme, systemChoiceLabel,
} from '../src/lib/theme.ts';

const FRONTEND = fileURLToPath(new URL('..', import.meta.url));
const BOOT = readFileSync(join(FRONTEND, 'public', 'theme-boot.js'), 'utf8');

function storage(entries = {}) {
  const data = new Map(Object.entries(entries));
  return {
    getItem: k => (data.has(k) ? data.get(k) : null),
    setItem: (k, v) => data.set(k, String(v)),
    data,
  };
}

const blocked = { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); } };

/** A matchMedia whose answer can change, like the system switching between light and dark. */
function systemTheme(dark) {
  const listeners = [];
  const query = { get matches() { return dark; }, addEventListener: (_type, fn) => listeners.push(fn) };
  return {
    matchMedia: q => { assert.equal(q, '(prefers-color-scheme: dark)'); return query; },
    set(next) { dark = next; listeners.forEach(fn => fn()); },
  };
}

/** Runs theme-boot.js as the page would, and returns the theme it set and the color-scheme meta. */
function boot({ saved, store, systemDark }) {
  const meta = { content: 'light dark', setAttribute(name, value) { assert.equal(name, 'content'); this.content = value; } };
  const attrs = {};
  const window = {
    localStorage: store ?? storage(saved === undefined ? {} : { [THEME_KEY]: saved }),
    matchMedia: systemTheme(systemDark).matchMedia,
  };
  const document = {
    documentElement: { setAttribute: (name, value) => { attrs[name] = value; } },
    querySelector: sel => (sel === 'meta[name="color-scheme"]' ? meta : null),
  };
  vm.runInNewContext(BOOT, { window, document });
  return { theme: attrs['data-theme'], scheme: meta.content };
}

test('only system, light and dark are choices', () => {
  for (const ok of ['system', 'light', 'dark']) assert.ok(isThemeChoice(ok), ok);
  for (const bad of ['Dark', 'auto', '', null, undefined, 1]) assert.ok(!isThemeChoice(bad), String(bad));
});

test('the saved choice is read back, and anything else follows the system', () => {
  assert.equal(readThemeChoice(storage({ [THEME_KEY]: 'dark' })), 'dark');
  assert.equal(readThemeChoice(storage({ [THEME_KEY]: 'light' })), 'light');
  assert.equal(readThemeChoice(storage({ [THEME_KEY]: 'system' })), 'system');
  assert.equal(readThemeChoice(storage({ [THEME_KEY]: 'purple' })), 'system');
  assert.equal(readThemeChoice(storage()), 'system');
  assert.equal(readThemeChoice(blocked), 'system');
});

test('system follows the system, light and dark ignore it', () => {
  assert.equal(resolveTheme('system', true), 'dark');
  assert.equal(resolveTheme('system', false), 'light');
  for (const systemDark of [true, false]) {
    assert.equal(resolveTheme('light', systemDark), 'light');
    assert.equal(resolveTheme('dark', systemDark), 'dark');
  }
});

test('the first choice names the system the app runs on', () => {
  assert.equal(systemChoiceLabel('win32'), 'Same as Windows');
  assert.equal(systemChoiceLabel('darwin'), 'Same as macOS');
  assert.equal(systemChoiceLabel('linux'), 'Same as the system');
});

test('the boot script sets the same theme as the app for every saved choice', () => {
  for (const saved of [undefined, 'system', 'light', 'dark', 'purple', '']) {
    for (const systemDark of [true, false]) {
      const expected = resolveTheme(readThemeChoice(storage(saved === undefined ? {} : { [THEME_KEY]: saved })), systemDark);
      const got = boot({ saved, systemDark });
      assert.equal(got.theme, expected, `saved ${saved}, system ${systemDark ? 'dark' : 'light'}`);
      // The empty page before the stylesheet is painted in the same scheme
      assert.equal(got.scheme, expected);
    }
  }
});

test('the boot script follows the system when storage is blocked', () => {
  assert.equal(boot({ store: blocked, systemDark: true }).theme, 'dark');
  assert.equal(boot({ store: blocked, systemDark: false }).theme, 'light');
});

test('index.html loads the boot script as a file in the head, before the app, with no inline script', () => {
  const html = readFileSync(join(FRONTEND, 'index.html'), 'utf8');
  const head = html.slice(0, html.indexOf('</head>'));
  assert.match(head, /<script src="\/theme-boot\.js"><\/script>/, 'a plain blocking script in the head');
  assert.ok(html.indexOf('theme-boot.js') < html.indexOf('type="module"'), 'before the app');
  for (const tag of html.match(/<script\b[^>]*>[\s\S]*?<\/script>/g)) {
    assert.match(tag, /^<script\b[^>]*\bsrc="[^"]+"[^>]*><\/script>$/, `inline code needs 'unsafe-inline': ${tag}`);
  }
  // Should the script not run, the styles follow the system by themselves
  assert.match(html, /<html lang="en" data-theme="system"/);
  assert.match(head, /<meta name="color-scheme" content="light dark" \/>/);
});

let calls, system, failSetTheme;
beforeEach(() => {
  calls = [];
  failSetTheme = false;
  system = systemTheme(false);
  globalThis.localStorage = storage();
  globalThis.document = { documentElement: { dataset: {} } };
  globalThis.window = {
    matchMedia: system.matchMedia,
    electronAPI: {
      getPlatform: () => 'darwin',
      setTheme: async choice => {
        calls.push(choice);
        if (failSetTheme) throw new Error('no answer');
      },
    },
  };
});

const shown = () => document.documentElement.dataset.theme;

test('a new choice is saved, shown at once and sent to the desktop app', () => {
  setThemeChoice('dark');
  assert.equal(localStorage.data.get(THEME_KEY), 'dark');
  assert.equal(shown(), 'dark');
  setThemeChoice('system');
  assert.equal(localStorage.data.get(THEME_KEY), 'system');
  assert.equal(shown(), 'light');
  assert.deepEqual(calls, ['dark', 'system']);
});

test('a choice still applies when it cannot be saved or the desktop app does not answer', async () => {
  globalThis.localStorage = blocked;
  failSetTheme = true;
  setThemeChoice('dark');
  assert.equal(shown(), 'dark');
  // A rejected bridge call must not become an unhandled rejection
  await new Promise(resolve => setTimeout(resolve, 10));
});

test('at start the saved choice is applied and sent; "system" then follows the system', () => {
  localStorage.setItem(THEME_KEY, 'system');
  startTheme();
  assert.equal(shown(), 'light');
  assert.deepEqual(calls, ['system']);
  system.set(true);
  assert.equal(shown(), 'dark');
  system.set(false);
  assert.equal(shown(), 'light');
});

test('a fixed choice ignores the system switching', () => {
  localStorage.setItem(THEME_KEY, 'light');
  startTheme();
  system.set(true);
  assert.equal(shown(), 'light');
});

test('the platform comes from the desktop app, or else from the browser', () => {
  assert.equal(currentPlatform(), 'darwin');
  delete window.electronAPI;
  const real = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  try {
    for (const [platform, expected] of [['Win32', 'win32'], ['MacIntel', 'darwin'], ['Linux x86_64', 'linux']]) {
      Object.defineProperty(globalThis, 'navigator', { value: { platform }, configurable: true });
      assert.equal(currentPlatform(), expected, platform);
    }
  } finally {
    Object.defineProperty(globalThis, 'navigator', real);
  }
});
