// The window of the desktop app: its size limits, its menu bar and its title, that it shows only the
// app's page and tells only that page the secret, and the question before it closes. The compiled
// electron/dist/main.js runs in plain Node with a stand-in 'electron' module, so no window opens and
// no backend starts.
const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const os = require('node:os');
const path = require('node:path');
const { fileURLToPath, pathToFileURL } = require('node:url');

const DIST = path.join(__dirname, '..', 'dist');
const page = require(path.join(DIST, 'page.js'));

let root;
beforeEach(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), 'frostsweep-window-')); });
afterEach(() => { fs.rmSync(root, { recursive: true, force: true }); });

// main.js with stand-ins for Electron and for the backend, which never starts here.
function loadMain({ isPackaged = false, python = {}, dialog = {}, dist = DIST } = {}) {
  const windows = [];
  const handlers = {};
  class BrowserWindow {
    constructor(options) {
      this.options = options;
      this.events = {};
      this.closed = 0;
      this.webContents = {
        events: {},
        on(event, fn) { (this.events[event] ??= []).push(fn); },
        setWindowOpenHandler(fn) { this.openWindow = fn; },
      };
      windows.push(this);
    }
    on(event, fn) { (this.events[event] ??= []).push(fn); }
    loadURL(address) { (this.loaded ??= []).push(address); return Promise.resolve(); }
    setBackgroundColor() {}
    isDestroyed() { return false; }
    close() { this.closed += 1; }
    static getAllWindows() { return windows; }
  }
  const paths = { userData: path.join(root, 'userData') };
  const electron = {
    app: {
      isPackaged,
      getPath: name => paths[name],
      setPath: (name, value) => { paths[name] = value; },
      requestSingleInstanceLock: () => true,
      whenReady: () => Promise.resolve(),
      on() {},
      quit() {},
    },
    BrowserWindow,
    dialog,
    ipcMain: { handle: (channel, fn) => { handlers[channel] = fn; } },
    nativeTheme: { themeSource: 'system', shouldUseDarkColors: false, on() {} },
  };
  const backend = { getApiInfo: () => null, startPython: () => new Promise(() => {}), stopPython() {}, ...python };

  const realLoad = Module._load;
  Module._load = (id, ...rest) => {
    if (id === 'electron') return electron;
    if (id === './python') return backend;
    return realLoad.call(Module, id, ...rest);
  };
  try {
    const file = require.resolve(path.join(dist, 'main.js'));
    delete require.cache[file];
    require(file);
  } finally {
    Module._load = realLoad;
  }
  windows.handlers = handlers;
  return windows;
}

const settle = () => new Promise(resolve => setImmediate(resolve));

async function openWindow(options) {
  const windows = loadMain(options);
  await settle();
  assert.equal(windows.length, 1);
  windows[0].handlers = windows.handlers;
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

const API = { url: 'http://127.0.0.1:4321', token: 'the secret' };
const UI = pathToFileURL(page.UI_FILE).href;

test('the page keeps its isolation from the shell', async () => {
  const { webPreferences } = (await openWindow()).options;
  assert.equal(webPreferences.contextIsolation, true);
  assert.equal(webPreferences.nodeIntegration, false);
  assert.equal(webPreferences.sandbox, true);
});

test('only the one file is the packaged page, and only the page server the one in development', () => {
  for (const address of [UI, `${UI}#rules`, `${UI}?x=1`]) assert.ok(page.isAppPage(address, true), address);
  for (const address of [
    `${UI}.html`, UI.replace('index.html', ''), UI.replace('index.html', 'other.html'), UI.replace('file:///', 'file://server/'),
    'http://localhost:5173/', 'https://example.com/index.html', 'data:text/html,hello', 'about:blank', 'file:///%zz', '', 'not an address',
  ]) assert.ok(!page.isAppPage(address, true), address);
  assert.ok(page.isAppPage('http://localhost:5173/', false));
  for (const address of [
    UI, 'http://localhost:5174/', 'https://localhost:5173/', 'http://127.0.0.1:5173/', 'http://localhost:5173.example.com/',
    'http://localhost:5173@example.com/', 'data:text/html,hello', 'about:blank', '',
  ]) assert.ok(!page.isAppPage(address, false), address);
});

for (const [isPackaged, home] of [[true, UI], [false, 'http://localhost:5173/']]) {
  const how = isPackaged ? 'packaged' : 'in development';

  test(`the secret goes only to the app's page in the app's window, ${how}`, async () => {
    const win = await openWindow({ isPackaged, python: { getApiInfo: () => API } });
    const ask = win.handlers['get-api-info'];
    const top = url => ({ url, parent: null });
    const sender = win.webContents;
    assert.deepEqual(ask({ sender, senderFrame: top(home) }), API);
    const refused = {
      'another page': { sender, senderFrame: top('https://example.com/') },
      'the page shown while the backend starts': { sender, senderFrame: top('data:text/html,hello') },
      'a frame in the page': { sender, senderFrame: { url: home, parent: top(home) } },
      'another window': { sender: {}, senderFrame: top(home) },
      'a page that is gone': { sender, senderFrame: null },
    };
    for (const [who, event] of Object.entries(refused)) assert.throws(() => ask(event), /Only the FrostSweep page/, who);
    win.events.closed[0]();
    assert.throws(() => ask({ sender, senderFrame: top(home) }), /Only the FrostSweep page/, 'the window is closed');
  });

  test(`the window goes to no other page and opens no other window, ${how}`, async () => {
    const { webContents } = await openWindow({ isPackaged });
    const allowed = (name, event) => {
      let prevented = false;
      assert.equal(webContents.events[name].length, 1);
      webContents.events[name][0]({ ...event, preventDefault: () => { prevented = true; } });
      return !prevented;
    };
    assert.ok(allowed('will-frame-navigate', { url: home, isMainFrame: true }), 'the page can load itself again');
    assert.ok(!allowed('will-frame-navigate', { url: home, isMainFrame: false }));
    for (const url of ['https://example.com/', 'file:///C:/Users/sam/Downloads/page.html', 'http://127.0.0.1:4321/api/health', 'data:text/html,hello']) {
      assert.ok(!allowed('will-frame-navigate', { url, isMainFrame: true }), url);
      assert.ok(!allowed('will-redirect', { url, isMainFrame: true }), url);
    }
    assert.deepEqual(webContents.openWindow({ url: home }), { action: 'deny' });
  });
}

test('the packaged page gets the secret from any folder the app is in', async () => {
  // Electron's own loadFile leaves a percent sign as it is, and then the address reads as another path
  for (const folder of ['100% apps', '50%20off', 'C# tools', 'plain']) {
    const dist = path.join(root, folder, 'electron', 'dist');
    fs.cpSync(DIST, dist, { recursive: true });
    const win = await openWindow({
      dist, isPackaged: true, python: { startPython: () => Promise.resolve(API), getApiInfo: () => API },
    });
    await settle();
    const address = win.loaded.at(-1);
    assert.equal(fileURLToPath(address), path.join(root, folder, 'frontend', 'dist', 'index.html'));
    const event = { sender: win.webContents, senderFrame: { url: address, parent: null } };
    assert.deepEqual(win.handlers['get-api-info'](event), API, folder);
  }
});

// Press the X. Gives what was asked, and whether the window then closed.
async function closeWindow(callBackend, response = 0) {
  const asked = [];
  const calls = [];
  const win = await openWindow({
    python: { getApiInfo: () => API, callBackend: (...args) => { calls.push(args); return callBackend(); } },
    dialog: { showMessageBox: async (_win, box) => { asked.push(box.message); return { response }; } },
  });
  let prevented = false;
  win.events.close[0]({ preventDefault: () => { prevented = true; } });
  assert.ok(prevented, 'the window waits for the answer');
  await settle();
  assert.deepEqual(calls, [[API, '/api/job']], 'with the secret');
  return { asked, closed: win.closed === 1 };
}
const job = kind => () => Promise.resolve({ json: async () => ({ running: kind !== null, kind }) });

test('closing asks first while files move or go back, and only then', async () => {
  for (const kind of ['organize', 'undo']) {
    const { asked, closed } = await closeWindow(job(kind));
    assert.deepEqual(asked, ['FrostSweep is still moving files.'], kind);
    assert.equal(closed, false, 'Keep open');
    assert.equal((await closeWindow(job(kind), 1)).closed, true, 'Close anyway');
  }
  for (const kind of ['preview', 'duplicates', null]) {
    assert.deepEqual(await closeWindow(job(kind)), { asked: [], closed: true }, `${kind}`);
  }
  assert.deepEqual(await closeWindow(() => Promise.reject(new Error('gone'))), { asked: [], closed: true });
});
