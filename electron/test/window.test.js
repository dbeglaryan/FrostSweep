// The window of the desktop app: its size limits, its menu bar and its title. The compiled
// electron/dist/main.js runs in plain Node with a stand-in 'electron' module, so no window opens and
// no backend starts.
const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const os = require('node:os');
const path = require('node:path');

const DIST = path.join(__dirname, '..', 'dist');

let root;
beforeEach(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), 'frostsweep-window-')); });
afterEach(() => { fs.rmSync(root, { recursive: true, force: true }); });

// main.js with stand-ins for Electron and for the backend, which never starts here.
function loadMain() {
  const windows = [];
  class BrowserWindow {
    constructor(options) {
      this.options = options;
      this.events = {};
      windows.push(this);
    }
    on(event, fn) { (this.events[event] ??= []).push(fn); }
    loadURL() { return Promise.resolve(); }
    setBackgroundColor() {}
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
    ipcMain: { handle() {} },
    nativeTheme: { themeSource: 'system', shouldUseDarkColors: false, on() {} },
  };
  const python = { getApiPort: () => null, startPython: () => new Promise(() => {}), stopPython() {} };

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
  return windows;
}

const settle = () => new Promise(resolve => setImmediate(resolve));

async function openWindow() {
  const windows = loadMain();
  await settle();
  assert.equal(windows.length, 1);
  return windows[0];
}

test('the window can be made as small as 400 by 500, where the page has its narrow layout', async () => {
  const win = await openWindow();
  assert.equal(win.options.minWidth, 400);
  assert.equal(win.options.minHeight, 500);
  assert.equal(win.options.width, 1100, 'it still opens at its usual size');
  assert.equal(win.options.height, 800);
});

test('the menu bar stays hidden until Alt is pressed', async () => {
  const win = await openWindow();
  assert.equal(win.options.autoHideMenuBar, true);
});

test('the window shows the title the page sets, and keeps its own until then', async () => {
  const win = await openWindow();
  assert.equal(win.options.title, 'FrostSweep');
  const handlers = win.events['page-title-updated'] ?? [];
  assert.equal(handlers.length, 1, 'main listens for the page title');
  const update = (title, explicitSet) => {
    let prevented = false;
    handlers[0]({ preventDefault: () => { prevented = true; } }, title, explicitSet);
    return !prevented;
  };
  assert.equal(update('Rules – FrostSweep', true), true, 'a title the page sets is shown');
  assert.equal(update('Moving 212 files – FrostSweep', true), true);
  // A page without a <title> would put its file name or address on the window
  assert.equal(update('index.html', false), false);
  assert.equal(update('', true), false);
  assert.equal(update('   ', true), false);
});
