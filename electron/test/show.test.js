// "Show in folder" of the Duplicates page: what the main process passes on to the system, which is
// only ever a plain file on this computer, and only when the app's own page asks. The compiled code
// runs in plain Node with a stand-in 'electron' module, so no folder opens.
const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const DIST = path.join(__dirname, '..', 'dist');
const { localPath, showInFolder } = require(path.join(DIST, 'show.js'));

let root;
// realpath: the file service sends paths with every link followed, and a temp folder can be one
beforeEach(() => { root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'frostsweep-show-'))); });
afterEach(() => { fs.rmSync(root, { recursive: true, force: true }); });

async function ask(file) {
  const shown = [];
  return { answer: await showInFolder(file, process.platform, f => shown.push(f)), shown };
}

test('only a full path on this computer counts', () => {
  assert.equal(localPath('C:\\in\\a b.txt', 'win32'), 'C:\\in\\a b.txt');
  assert.equal(localPath('d:/in/a.txt', 'win32'), 'd:\\in\\a.txt');
  for (const bad of [
    'a.txt', 'C:a.txt', '\\in\\a.txt', '\\\\server\\share\\a.txt', '//server/share/a.txt', '\\\\?\\C:\\a.txt', '\\\\.\\C:',
    'C:\\in\\a.txt:hidden', 'C:\\in\\..\\a.txt', 'C:\\in\\a.txt\0', 'file:///C:/a.txt', 'https://example.com/a', '', null, 7, ['C:\\a'],
  ]) assert.equal(localPath(bad, 'win32'), null, String(bad));
  assert.equal(localPath('/home/you/a.txt', 'linux'), '/home/you/a.txt');
  for (const bad of ['a.txt', '//server/a.txt', '/home/../a.txt', '/a\0', 'smb://server/a', undefined]) {
    assert.equal(localPath(bad, 'darwin'), null, String(bad));
  }
});

test('a server is never touched, not even to look', async () => {
  const looked = [];
  const look = async f => { looked.push(f); throw new Error('looked'); };
  assert.equal(await showInFolder('\\\\server\\share\\a.txt', 'win32', () => assert.fail('shown'), look), 'cannot');
  assert.deepEqual(looked, []);
});

test('a plain file is shown, and nothing else is', async () => {
  const file = path.join(root, 'a.txt');
  fs.writeFileSync(file, 'x');
  assert.deepEqual(await ask(file), { answer: 'shown', shown: [file] });
  assert.deepEqual(await ask(root), { answer: 'cannot', shown: [] }, 'a folder');
  assert.deepEqual(await ask(path.join(root, 'b.txt')), { answer: 'gone', shown: [] });
  assert.deepEqual(await ask(path.join(root, 'gone', 'b.txt')), { answer: 'gone', shown: [] });
});

test('nothing past a link is looked at or shown', async () => {
  fs.mkdirSync(path.join(root, 'real'));
  fs.writeFileSync(path.join(root, 'real', 'a.txt'), 'x');
  fs.symlinkSync(path.join(root, 'real'), path.join(root, 'link'), 'junction');
  const looked = [];
  const answer = await showInFolder(path.join(root, 'link', 'a.txt'), process.platform, () => assert.fail('shown'),
    f => { looked.push(f); return fs.promises.lstat(f); });
  assert.equal(answer, 'cannot');
  assert.equal(looked.at(-1), path.join(root, 'link'));
});

// main.js with stand-ins for Electron and for the backend, which never starts here.
async function loadMain(isPackaged) {
  const windows = [];
  const handlers = {};
  const shown = [];
  class BrowserWindow {
    constructor() { this.webContents = { on() {}, setWindowOpenHandler() {} }; windows.push(this); }
    on() {}
    loadURL() { return Promise.resolve(); }
    setBackgroundColor() {}
    isDestroyed() { return false; }
    static getAllWindows() { return windows; }
  }
  const electron = {
    app: {
      isPackaged, getPath: () => path.join(root, 'userData'), setPath() {}, requestSingleInstanceLock: () => true,
      whenReady: () => Promise.resolve(), on() {}, quit() {},
    },
    BrowserWindow,
    dialog: {},
    Menu: { buildFromTemplate: () => null, setApplicationMenu() {}, getApplicationMenu: () => null },
    ipcMain: { handle: (channel, fn) => { handlers[channel] = fn; } },
    nativeTheme: { themeSource: 'system', shouldUseDarkColors: false, on() {} },
    // Anything but showItemInFolder would be a call that is not a function, and fail the test
    shell: { showItemInFolder: f => shown.push(f) },
  };
  const python = { getApiPort: () => null, getApiInfo: () => null, startPython: () => new Promise(() => {}), stopPython() {} };
  const realLoad = Module._load;
  Module._load = (id, ...rest) => (id === 'electron' ? electron : id === './python' ? python : realLoad.call(Module, id, ...rest));
  try {
    const file = require.resolve(path.join(DIST, 'main.js'));
    delete require.cache[file];
    require(file);
  } finally {
    Module._load = realLoad;
  }
  await new Promise(resolve => setImmediate(resolve));
  return { handler: handlers['shell:showInFolder'], page: windows[0].webContents, shown };
}

test("only the app's own page can ask", async () => {
  const file = path.join(root, 'a.txt');
  fs.writeFileSync(file, 'x');
  const ui = pathToFileURL(path.join(DIST, '..', '..', 'frontend', 'dist', 'index.html')).href;
  for (const [packaged, own, other] of [
    [true, ui, 'http://localhost:5173/'],
    [false, 'http://localhost:5173/', ui],
  ]) {
    const { handler, page, shown } = await loadMain(packaged);
    const from = (url, sender = page, parent = null) => ({ sender, senderFrame: { url, parent } });
    for (const event of [
      from(other), from('https://example.com/'), from('data:text/html,x'), from('not an address'),
      from(own, {}), from(own, page, {}), { sender: page, senderFrame: null },
    ]) await assert.rejects(async () => handler(event, file), /Only the FrostSweep page/);
    assert.deepEqual(shown, []);
    assert.equal(await handler(from(`${own}#x`), file), 'shown');
    assert.deepEqual(shown, [file]);
    assert.equal(await handler(from(own), root), 'cannot');
    assert.deepEqual(shown, [file]);
  }
});
