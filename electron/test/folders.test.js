// The known folders of the welcome page and the drop of a folder: the compiled electron/dist
// folders.js, and main.js and preload.js run in plain Node with a stand-in 'electron' module, so no
// window opens, no backend starts and no real folder is read.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
const path = require('node:path');

const DIST = path.join(__dirname, '..', 'dist');
const folders = require(path.join(DIST, 'folders.js'));

const WIN_PATHS = {
  home: 'C:\\Users\\sam',
  downloads: 'C:\\Users\\sam\\Downloads',
  desktop: 'c:\\users\\sam\\onedrive\\Desktop',  // moved into OneDrive, in other case
};

test('Desktop inside OneDrive says so, and Downloads outside it does not', () => {
  const env = { OneDrive: 'C:\\Users\\sam\\OneDrive' };
  assert.deepEqual(folders.knownFolders(name => WIN_PATHS[name], env, 'win32'), {
    downloads: { path: 'C:\\Users\\sam\\Downloads', synced: null },
    desktop: { path: 'c:\\users\\sam\\onedrive\\Desktop', synced: 'OneDrive' },
  });
  // A work or school account has its own variable
  const work = folders.knownFolders(name => WIN_PATHS[name], { OneDriveCommercial: 'C:\\Users\\sam\\OneDrive' }, 'win32');
  assert.equal(work.desktop.synced, 'OneDrive');
  // Without the variables nothing is said to be synced
  assert.equal(folders.knownFolders(name => WIN_PATHS[name], {}, 'win32').desktop.synced, null);
});

test('a folder that only starts with the same letters is not inside', () => {
  assert.ok(folders.isInside('C:\\Users\\sam\\OneDrive', 'C:\\Users\\sam\\OneDrive', 'win32'));
  assert.ok(folders.isInside('C:\\Users\\sam\\OneDrive\\Desktop', 'c:\\users\\sam\\onedrive\\', 'win32'));
  assert.ok(!folders.isInside('C:\\Users\\sam\\OneDriveOld\\Desktop', 'C:\\Users\\sam\\OneDrive', 'win32'));
  assert.ok(!folders.isInside('C:\\Users\\sam', 'C:\\Users\\sam\\OneDrive', 'win32'));
  assert.ok(!folders.isInside('D:\\Users\\sam\\OneDrive\\Desktop', 'C:\\Users\\sam\\OneDrive', 'win32'));
  // Linux tells names apart by case
  assert.ok(!folders.isInside('/home/sam/dropbox/Desktop', '/home/sam/Dropbox', 'linux'));
  assert.ok(folders.isInside('/home/sam/Dropbox/Desktop', '/home/sam/Dropbox', 'linux'));
});

test('Dropbox and iCloud Drive are found in their usual places, and odd variables are ignored', () => {
  const mac = { home: '/Users/sam', downloads: '/Users/sam/Downloads', desktop: '/Users/sam/Library/Mobile Documents/com~apple~CloudDocs/Desktop' };
  assert.equal(folders.knownFolders(name => mac[name], {}, 'darwin').desktop.synced, 'iCloud Drive');
  const box = { ...WIN_PATHS, downloads: 'C:\\Users\\sam\\Dropbox\\Downloads' };
  assert.equal(folders.knownFolders(name => box[name], {}, 'win32').downloads.synced, 'Dropbox');
  const roots = folders.syncRoots({ OneDrive: '', OneDriveConsumer: 'OneDrive' }, 'C:\\Users\\sam', 'win32');
  assert.deepEqual(roots.map(r => r.service), ['Dropbox', 'iCloud Drive'], 'an empty or relative OneDrive path is no root');
});

test('a folder the system cannot name is left out', () => {
  const known = folders.knownFolders(name => {
    if (name === 'desktop') throw new Error('Failed to get desktop path');
    return name === 'downloads' ? '' : WIN_PATHS[name];
  }, {}, 'win32');
  assert.deepEqual(known, { downloads: null, desktop: null });
});

// main.js with stand-ins for Electron and for the backend, which never starts here.
function loadMain(paths) {
  const handlers = {};
  const asked = [];
  class BrowserWindow {
    on() {}
    loadURL() { return Promise.resolve(); }
    setBackgroundColor() {}
    isDestroyed() { return false; }
    static getAllWindows() { return []; }
  }
  const electron = {
    app: {
      isPackaged: false,
      getPath: name => { asked.push(name); return paths[name]; },
      setPath: (name, value) => { paths[name] = value; },
      requestSingleInstanceLock: () => false,  // quit at once: no window is made
      whenReady: () => Promise.resolve(),
      on() {},
      quit() {},
    },
    BrowserWindow,
    dialog: {},
    ipcMain: { handle: (channel, fn) => { handlers[channel] = fn; } },
    nativeTheme: { themeSource: 'system', shouldUseDarkColors: false, on() {} },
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
  return { handlers, asked };
}

test('the main process gives the known folders, takes nothing from the page and returns only paths', () => {
  const paths = { userData: path.join(__dirname, 'unused'), home: '/home/sam', downloads: '/home/sam/Downloads', desktop: '/home/sam/Desktop' };
  const { handlers, asked } = loadMain(paths);
  const known = handlers['folders:known'];
  assert.equal(typeof known, 'function');
  asked.length = 0;
  const answer = known({});
  for (const folder of [answer.downloads, answer.desktop]) {
    assert.deepEqual(Object.keys(folder).sort(), ['path', 'synced']);
    assert.equal(typeof folder.path, 'string');
  }
  assert.deepEqual([answer.downloads.path, answer.desktop.path].map(p => path.basename(p)), ['Downloads', 'Desktop']);
  // Anything the page sends is refused before a path is read
  asked.length = 0;
  for (const sent of ['C:\\Windows', { path: '/etc' }, null]) {
    assert.throws(() => known({}, sent), /takes no arguments/);
  }
  assert.deepEqual(asked, []);
});

function loadPreload(webUtils) {
  let api;
  const invoked = [];
  const electron = {
    contextBridge: { exposeInMainWorld: (name, value) => { assert.equal(name, 'electronAPI'); api = value; } },
    ipcRenderer: { invoke: (...args) => { invoked.push(args); return Promise.resolve(null); } },
    webUtils,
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
  return { api, invoked };
}

test('the page asks for the known folders on their channel and can pass nothing on', async () => {
  const { api, invoked } = loadPreload({ getPathForFile: () => '' });
  await api.getKnownFolders('C:\\Windows', { path: '/etc' });
  assert.deepEqual(invoked, [['folders:known']]);
  assert.equal(typeof loadMain({ userData: __dirname }).handlers['folders:known'], 'function', 'main listens on the same channel');
});

test('a dropped folder gives its path, and anything else gives null', () => {
  const dropped = { name: 'Holiday photos' };
  const { api, invoked } = loadPreload({
    getPathForFile: file => {
      if (file === dropped) return 'C:\\Users\\sam\\Pictures\\Holiday photos';
      if (file && file.name === 'blank') return '';
      throw new TypeError('Error processing argument at index 0, conversion failure');
    },
  });
  assert.equal(api.getPathForFile(dropped), 'C:\\Users\\sam\\Pictures\\Holiday photos');
  for (const other of [{ name: 'blank' }, 'C:\\Windows', null, undefined, 42]) assert.equal(api.getPathForFile(other), null);
  assert.deepEqual(invoked, [], 'reading the path of a drop asks the main process nothing');
});
