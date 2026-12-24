// The theme in the desktop app: the compiled electron/dist/theme.js, and main.js and preload.js
// run in plain Node with a stand-in 'electron' module, so no window opens and no backend starts.
const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const os = require('node:os');
const path = require('node:path');

const DIST = path.join(__dirname, '..', 'dist');
const theme = require(path.join(DIST, 'theme.js'));

// The window colours must be the page's own tokens, or the window flashes a different colour.
const CSS = fs.readFileSync(path.join(__dirname, '..', '..', 'frontend', 'src', 'index.css'), 'utf8');
function token(selector, name) {
  const start = CSS.indexOf(`${selector} {`);
  assert.ok(start >= 0, `index.css has ${selector}`);
  const body = CSS.slice(start, CSS.indexOf('}', start));
  return body.match(new RegExp(`--${name}:\\s*(#[0-9A-Fa-f]{6});`))[1];
}
const LIGHT = { bg: token(':root, [data-theme=light]', 'bg'), text: token(':root, [data-theme=light]', 'text') };
const DARK = { bg: token('[data-theme=dark]', 'bg'), text: token('[data-theme=dark]', 'text') };

let root;
beforeEach(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), 'frostsweep-theme-')); });
afterEach(() => { fs.rmSync(root, { recursive: true, force: true }); });

test('only system, light and dark are accepted', () => {
  for (const ok of ['system', 'light', 'dark']) assert.ok(theme.isThemeChoice(ok), ok);
  for (const bad of ['Dark', 'auto', '', null, undefined, 1, {}, ['dark']]) assert.ok(!theme.isThemeChoice(bad), String(bad));
});

test('a saved choice survives a restart; a missing or broken file follows the system', () => {
  const file = path.join(root, 'theme.json');
  assert.equal(theme.readSavedTheme(file), 'system');
  for (const choice of ['dark', 'light', 'system']) {
    theme.saveTheme(file, choice);
    assert.equal(theme.readSavedTheme(file), choice);
  }
  for (const broken of ['{', '', 'null', '"dark"', '{"theme":"purple"}', '{"theme":["dark"]}']) {
    fs.writeFileSync(file, broken);
    assert.equal(theme.readSavedTheme(file), 'system', broken);
  }
});

test('the window background is the page background of each theme', () => {
  assert.equal(theme.windowBackground(false).toLowerCase(), LIGHT.bg.toLowerCase());
  assert.equal(theme.windowBackground(true).toLowerCase(), DARK.bg.toLowerCase());
});

test('the starting page uses the tokens of both themes, the mark and no script', () => {
  const url = theme.startingPage();
  assert.ok(url.startsWith('data:text/html;charset=utf-8,'));
  const html = decodeURIComponent(url.slice(url.indexOf(',') + 1));
  for (const colour of [LIGHT.bg, LIGHT.text, DARK.bg, DARK.text]) assert.ok(html.includes(colour), colour);
  assert.match(html, /@media \(prefers-color-scheme:dark\)\{html\{color-scheme:dark;background:#12181B/);
  assert.match(html, /<svg width="48" height="48" aria-hidden="true" /);
  assert.ok(html.includes('Starting FrostSweep\u2026'));
  assert.ok(!/<script/i.test(html));
  assert.ok(html.startsWith('<!doctype html><html lang="en">'));
});

// main.js with stand-ins for Electron and for the backend, which never starts here.
function loadMain({ saved, systemDark = false } = {}) {
  const userData = path.join(root, 'userData-dev');
  fs.mkdirSync(userData, { recursive: true });
  if (saved) fs.writeFileSync(path.join(userData, 'theme.json'), JSON.stringify({ theme: saved }));

  const handlers = {};
  const windows = [];
  const listeners = {};
  const nativeTheme = {
    themeSource: 'system',
    get shouldUseDarkColors() { return this.themeSource === 'dark' || (this.themeSource === 'system' && systemDark); },
    on: (event, fn) => { listeners[event] = fn; },
  };
  class BrowserWindow {
    constructor(options) {
      this.options = options;
      this.backgrounds = [];
      this.loaded = [];
      this.sourceAtCreate = nativeTheme.themeSource;
      this.webContents = { on() {}, setWindowOpenHandler() {} };
      windows.push(this);
    }
    on() {}
    loadURL(url) { this.loaded.push(url); return Promise.resolve(); }
    setBackgroundColor(colour) { this.backgrounds.push(colour); }
    isDestroyed() { return false; }
    static getAllWindows() { return windows; }
  }
  const paths = { userData: path.join(root, 'userData') };
  const electron = {
    app: {
      isPackaged: false,
      getPath: name => paths[name],
      setPath: (name, value) => { paths[name] = value; },
      requestSingleInstanceLock: () => true,
      whenReady: () => Promise.resolve(),
      on() {},
      quit() {},
    },
    BrowserWindow,
    dialog: {},
    Menu: { buildFromTemplate: () => null, setApplicationMenu() {}, getApplicationMenu: () => null },
    ipcMain: { handle: (channel, fn) => { handlers[channel] = fn; } },
    nativeTheme,
  };
  const python = { getApiInfo: () => null, startPython: () => new Promise(() => {}), stopPython() {} };

  const realLoad = Module._load;
  Module._load = (id, ...rest) => {
    if (id === 'electron') return electron;
    if (id === './python') return python;
    return realLoad.call(Module, id, ...rest);
  };
  try {
    const file = require.resolve(path.join(DIST, 'main.js'));
    delete require.cache[file];
    require(file);
  } finally {
    Module._load = realLoad;
  }
  return { handlers, windows, listeners, nativeTheme, setDark: v => { systemDark = v; }, file: path.join(userData, 'theme.json') };
}

const settle = () => new Promise(resolve => setImmediate(resolve));

test('the window opens in the saved theme, set before the window exists', async () => {
  for (const [saved, systemDark, bg] of [['dark', false, DARK.bg], ['light', true, LIGHT.bg], [undefined, true, DARK.bg], [undefined, false, LIGHT.bg]]) {
    const main = loadMain({ saved, systemDark });
    await settle();
    assert.equal(main.windows.length, 1);
    const [win] = main.windows;
    assert.equal(win.sourceAtCreate, saved ?? 'system');
    assert.equal(win.options.backgroundColor, bg, `saved ${saved}, system dark ${systemDark}`);
    assert.ok(win.loaded[0].startsWith('data:text/html'), 'the starting page comes first');
    fs.rmSync(path.join(root, 'userData-dev'), { recursive: true, force: true });
  }
});

test('setTheme sets the theme source and the window colour, and keeps the choice', async () => {
  const main = loadMain({ systemDark: true });
  await settle();
  const [win] = main.windows;
  const setTheme = main.handlers['theme:set'];
  assert.equal(typeof setTheme, 'function');

  await setTheme({}, 'light');
  assert.equal(main.nativeTheme.themeSource, 'light');
  assert.equal(win.backgrounds.at(-1), LIGHT.bg);
  assert.equal(theme.readSavedTheme(main.file), 'light');

  await setTheme({}, 'system');
  assert.equal(main.nativeTheme.themeSource, 'system');
  assert.equal(win.backgrounds.at(-1), DARK.bg);
  assert.equal(theme.readSavedTheme(main.file), 'system');
});

test('setTheme refuses anything else and changes nothing', async () => {
  const main = loadMain({ saved: 'dark' });
  await settle();
  const [win] = main.windows;
  for (const bad of ['Dark', 'blue', '', null, undefined, 42, { theme: 'light' }]) {
    assert.throws(() => main.handlers['theme:set']({}, bad), /system, light or dark/);
  }
  assert.equal(main.nativeTheme.themeSource, 'dark');
  assert.deepEqual(win.backgrounds, []);
  assert.equal(theme.readSavedTheme(main.file), 'dark');
});

test('with "system" the window follows when the system switches', async () => {
  const main = loadMain({ systemDark: false });
  await settle();
  const [win] = main.windows;
  main.setDark(true);
  main.listeners.updated();
  assert.equal(win.backgrounds.at(-1), DARK.bg);
});

test('the page reaches setTheme through the preload bridge on the same channel', async () => {
  let api;
  const invoked = [];
  const electron = {
    contextBridge: { exposeInMainWorld: (name, value) => { assert.equal(name, 'electronAPI'); api = value; } },
    ipcRenderer: { invoke: (...args) => { invoked.push(args); return Promise.resolve(); } },
  };
  const realLoad = Module._load;
  Module._load = (id, ...rest) => (id === 'electron' ? electron : realLoad.call(Module, id, ...rest));
  try {
    const file = require.resolve(path.join(DIST, 'preload.js'));
    delete require.cache[file];
    require(file);
  } finally {
    Module._load = realLoad;
  }
  await api.setTheme('dark');
  assert.deepEqual(invoked, [['theme:set', 'dark']]);
  const main = loadMain();
  assert.equal(typeof main.handlers['theme:set'], 'function', 'main listens on the channel the preload uses');
});

test('the mark is one drawing: on the starting page, in the page and as the icon of the program', () => {
  const root = path.join(__dirname, '..', '..');
  const icon = fs.readFileSync(path.join(root, 'frontend', 'public', 'icon.svg'), 'utf8');
  assert.match(icon, /^<svg [^>]*viewBox=/);
  const drawing = icon.slice(icon.indexOf('>') + 1);
  assert.ok(decodeURIComponent(theme.startingPage()).includes(drawing), 'the starting page shows another mark');
  const { build } = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  for (const file of [build.win.icon, build.mac.icon, build.linux.icon]) {
    assert.ok(fs.statSync(path.join(root, file)).size > 0, file);
  }
});
