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
beforeEach(() => { root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'frostsweep-window-'))); });
afterEach(() => { fs.rmSync(root, { recursive: true, force: true }); });

// main.js with stand-ins for Electron and for the backend, which never starts here.
function loadMain({ isPackaged = false, python = {}, dialog = {}, menu = {}, dist = DIST, shell = {} } = {}) {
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
        send(...message) { (this.sent ??= []).push(message); },
      };
      windows.push(this);
    }
    on(event, fn) { (this.events[event] ??= []).push(fn); }
    loadURL(address) { (this.loaded ??= []).push(address); return Promise.resolve(); }
    setBackgroundColor() {}
    setAccentColor() {}
    setProgressBar(value) { (this.bar ??= []).push(value); }
    flashFrame(on) { (this.flashes ??= []).push(on); }
    isFocused() { return this.focused !== false; }
    once(event, fn) { this.on(event, fn); }
    isDestroyed() { return false; }
    close() { this.closed += 1; }
    static getAllWindows() { return windows; }
  }
  const paths = { userData: path.join(root, 'userData') };
  const electron = {
    app: {
      isPackaged,
      getVersion: () => '2.0.0',
      getPath: name => paths[name],
      setPath: (name, value) => { paths[name] = value; },
      requestSingleInstanceLock: () => true,
      whenReady: () => Promise.resolve(),
      on() {},
      quit() {},
    },
    BrowserWindow,
    // The items as main gives them, with their submenus read through by id
    Menu: {
      buildFromTemplate: template => ({
        template, getMenuItemById: id => template.flatMap(m => m.submenu ?? []).find(item => item.id === id) ?? null,
      }),
      setApplicationMenu(built) { menu.built = built; },
      getApplicationMenu: () => menu.built ?? null,
    },
    dialog,
    shell,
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

// Press the X while the backend does a job. Gives what was asked, what the backend was told, and whether
// the window then closed. `reply` answers the calls to stop the job, one after the other.
async function closeWindow(job, { response = 0, reply = [{ cancelled: false }] } = {}) {
  const asked = [];
  const calls = [];
  const win = await openWindow({
    python: {
      getApiInfo: () => API,
      callBackend: async (to, route, body) => {
        assert.equal(to, API, 'with the secret');
        calls.push(body ? [route, body] : [route]);
        const answer = route === '/api/job' ? job : reply.shift();
        if (answer instanceof Error || !answer) throw answer ?? new Error('gone');
        return { json: async () => answer };
      },
    },
    dialog: { showMessageBox: async (_win, box) => { asked.push(box); return { response }; } },
  });
  let prevented = false;
  const press = () => win.events.close[0]({ preventDefault: () => { prevented = true; } });
  press();
  assert.ok(prevented, 'the window waits for the answer');
  await settle();
  return { asked, calls, win, press, closed: () => win.closed === 1 };
}
const job = (kind, over = {}) => ({ running: kind !== null, id: kind && 'j1', kind, current: 122, total: 212, ...over });
const until = async done => { for (let i = 0; i < 200 && !done(); i++) await new Promise(r => setTimeout(r, 20)); };

test('closing asks first while files move or go back, and only then', async () => {
  const [move, undo] = [await closeWindow(job('organize')), await closeWindow(job('undo'))];
  const { message, detail, buttons, defaultId, cancelId } = move.asked[0];
  assert.equal(message, 'Stop moving and close FrostSweep?');
  // The file it has come to is not done yet
  assert.equal(detail, '121 of 212 files are done. FrostSweep will finish the current file, then close. You can put the moved files back later from History.');
  assert.deepEqual([buttons, defaultId, cancelId], [['Keep moving', 'Stop and close'], 0, 0]);
  assert.equal(undo.asked[0].message, 'Stop putting files back and close FrostSweep?');
  for (const kept of [move, undo]) {
    assert.deepEqual(kept.calls, [['/api/job']], 'nothing is stopped');
    assert.equal(kept.closed(), false);
  }
  assert.doesNotMatch((await closeWindow(job('organize', { current: 0, total: null }))).asked[0].detail, /null|-1/);
  for (const kind of ['preview', 'duplicates', null]) {
    const { asked, closed } = await closeWindow(job(kind));
    assert.deepEqual([asked, closed()], [[], true], `${kind}`);
  }
  const gone = await closeWindow(new Error('gone'));
  assert.deepEqual([gone.asked, gone.closed()], [[], true]);
});

test('Stop and close tells that job to stop, and closes only once it has ended', async () => {
  const { calls, win, closed } = await closeWindow(job('organize'), {
    response: 1, reply: [{ cancelled: true }, new Error('no answer in time'), { cancelled: true }, { cancelled: false }],
  });
  assert.equal(closed(), false, 'the file on its way is finished first');
  await until(() => win.closed > 0);
  assert.equal(win.closed, 1);
  assert.deepEqual(calls.slice(1), Array(4).fill(['/api/job/cancel', { id: 'j1' }]));
});

// The same while the backend does not answer in time: `answers` is what each call gives, the last one again and again.
async function closeLateWindow(answers, { response = [], heard = true, api = () => API } = {}) {
  const asked = [];
  const calls = [];
  const win = await openWindow({
    python: {
      getApiInfo: api,
      callBackend: async (_to, route) => {
        calls.push(route);
        const next = answers.length > 1 ? answers.shift() : answers[0];
        const answer = typeof next === 'function' ? next() : next;
        if (answer instanceof Error) throw answer;
        return { json: async () => answer };
      },
    },
    dialog: { showMessageBox: async (_win, box) => { asked.push(box.message); return { response: response.shift() ?? 0 }; } },
  });
  if (heard) win.handlers['window:progress']({ sender: win.webContents, senderFrame: { url: 'http://localhost:5173/', parent: null } }, 0.5);
  win.events.close[0]({ preventDefault() {} });
  await settle();
  return { asked, calls, win };
}
const LATE = new Error('no answer in time');
const STOP = 'Stop moving and close FrostSweep?';

test('closing asks also when a backend that moves files answers too late', async () => {
  const kept = await closeLateWindow([LATE]);
  assert.deepEqual([kept.asked, kept.calls, kept.win.closed], [[STOP], ['/api/job'], 0], 'asked at once');
  // Stop and close: the job is stopped once it can be reached
  const stopped = await closeLateWindow([LATE, LATE, job('organize'), { cancelled: true }, { cancelled: false }], { response: [1] });
  assert.equal(stopped.win.closed, 0);
  await until(() => stopped.win.closed > 0);
  assert.deepEqual([stopped.asked, stopped.calls], [[STOP], [...Array(3).fill('/api/job'), ...Array(2).fill('/api/job/cancel')]]);
  // It never answers: the person decides whether to wait
  const silent = await closeLateWindow([LATE], { response: [1, 0, 1] });
  await until(() => silent.win.closed > 0);
  assert.deepEqual([silent.asked.length, silent.win.closed], [3, 1]);
  assert.match(silent.asked[2], /finishing the current file/);
});

test('pressing close again asks nothing twice, however slow the backend is', async () => {
  const slow = () => new Promise(resolve => setTimeout(() => resolve(job('organize')), 60));
  const asked = [];
  let open = 0;
  const win = await openWindow({
    python: { getApiInfo: () => API, callBackend: async (_to, route) => {
      if (route === '/api/job') { const answer = await slow(); return { json: async () => answer }; }
      throw LATE;  // it hangs once it is told to stop
    } },
    dialog: { showMessageBox: async (_win, { message }) => {
      asked.push(message);
      assert.equal(open += 1, 1, 'one question at a time');
      await new Promise(resolve => setTimeout(resolve, message === STOP ? 5 : 100));
      open -= 1;
      return { response: message === STOP || asked.length > 2 ? 1 : 0 };
    } },
  });
  const press = () => win.events.close[0]({ preventDefault() {} });
  press();
  await new Promise(resolve => setTimeout(resolve, 30));
  press();  // its answer comes after the person chose Stop and close
  await until(() => asked.length === 2);
  assert.match(asked[1], /finishing the current file/, 'not closed in the middle of a file without asking');
  press();
  press();
  assert.equal(win.closed, 0);
  await until(() => win.closed > 0);
  assert.deepEqual([asked.length, asked[0], win.closed], [3, STOP, 1]);
});

test('closing asks nothing when no files moved, or that backend is gone', async () => {
  const idle = await closeLateWindow([LATE], { heard: false });
  assert.deepEqual([idle.asked, idle.win.closed], [[], 1]);
  let now = API;
  const gone = await closeLateWindow([() => { now = null; return LATE; }], { api: () => now });
  assert.deepEqual([gone.asked, gone.win.closed], [[], 1]);
});

test('while the last file is finished, closing again asks whether to wait', async () => {
  const { asked, win, press } = await closeWindow(job('organize'), { response: 1, reply: Array(100).fill({ cancelled: true }) });
  press();
  await settle();
  assert.equal(asked.length, 2);
  assert.match(asked[1].message, /finishing the current file/);
  assert.deepEqual(asked[1].buttons, ['Wait', 'Close now']);
  assert.equal(win.closed, 1, 'Close now');
});

const from = win => ({ sender: win.webContents, senderFrame: { url: 'http://localhost:5173/', parent: null } });

test('the taskbar button shows how far files are, and flashes once they are done in the background', async () => {
  const win = await openWindow();
  const progress = win.handlers['window:progress'];
  progress(from(win), null);
  assert.equal(win.bar, undefined, 'nothing to take away');
  progress(from(win), 0.5);
  progress(from(win), 1);
  progress(from(win), null);
  assert.deepEqual([win.bar, win.flashes], [[0.5, 1, -1], undefined], 'no flash while the person looks at the window');
  win.focused = false;
  progress(from(win), 0);
  progress(from(win), null);
  assert.deepEqual(win.flashes, [true]);
  win.events.focus[0]();
  assert.deepEqual(win.flashes, [true, false]);
  for (const bad of [-0.1, 1.1, NaN, Infinity, '0.5', undefined, {}]) assert.throws(() => progress(from(win), bad), /number from 0 to 1/, String(bad));
  assert.equal(win.bar.length, 5);
});

test("only the app's own page can set the progress or open a folder", async () => {
  const opened = [];
  const images = path.join(fs.realpathSync.native(root), 'Images');
  fs.mkdirSync(images);
  const answers = { '/api/history?limit=1': { runs: [{ id: 'r1' }] }, '/api/config': { categories: ['images'], config: { images_location: images } } };
  const win = await openWindow({
    python: { getApiInfo: () => API, callBackend: async (_api, route) => ({ json: async () => answers[route] }) },
    shell: { openPath: async folder => { opened.push(folder); return ''; } },
  });
  const other = [
    { ...from(win), senderFrame: { url: 'https://example.com/', parent: null } }, { ...from(win), sender: {} },
    { ...from(win), senderFrame: null }, { ...from(win), senderFrame: { url: 'http://localhost:5173/', parent: {} } },
  ];
  for (const event of other) {
    assert.throws(() => win.handlers['window:progress'](event, 0.5), /Only the FrostSweep page/);
    assert.throws(() => win.handlers['shell:openFolder'](event, images), /Only the FrostSweep page/);
  }
  assert.equal(await win.handlers['shell:openFolder'](from(win), root), 'cannot');
  assert.deepEqual(opened, []);
  assert.equal(await win.handlers['shell:openFolder'](from(win), images), 'opened');
  assert.deepEqual(opened, [images + path.sep]);
  answers['/api/history?limit=1'] = { runs: [] };
  assert.equal(await win.handlers['shell:openFolder'](from(win), images), 'cannot', 'no run to undo');
});

// --- The menu bar ---

const MENU = require(path.join(DIST, 'menu.js'));
const labels = menu => menu.submenu.filter(i => i.visible !== false).map(i => (i.type === 'separator' ? '-' : i.label ?? i.role));

test('the menu bar has its four menus, and the packaged app no Reload and no developer tools', async () => {
  const menu = {};
  await openWindow({ isPackaged: true, menu });
  const shown = MENU.menuTemplate('win32', true, {});
  assert.deepEqual(shown.map(m => [m.label, labels(m)]), [
    ['&File', ['Choose folder…', 'Look through again', '-', 'Open settings folder', '-', 'E&xit']],
    ['&Edit', ['Undo', 'Redo', '-', 'Cut', 'Copy', 'Paste', '-', 'Select all']],
    ['&View', ['Zoom in', 'Zoom out', 'Actual size', '-', 'Full screen']],
    ['&Help', ['Keyboard shortcuts', 'About FrostSweep', '-', 'Source code', 'Report a problem']],
  ]);
  // Electron's own menu, whose keys reload the page and open the developer tools, is replaced
  assert.ok(menu.built, 'main sets the menu');
  const all = JSON.stringify([shown, menu.built.template, MENU.menuTemplate('darwin', true, {}), MENU.menuTemplate('linux', true, {})]);
  assert.doesNotMatch(all, /reload|devtools|developer/i);
  assert.match(JSON.stringify(MENU.menuTemplate('win32', false, {})), /"reload".*"toggleDevTools"/, 'development keeps them');
  assert.equal((await openWindow({ isPackaged: true })).options.webPreferences.devTools, false);
  assert.equal((await openWindow()).options.webPreferences.devTools, true);
});

test('on a Mac, About and Quit are in the menu of the app, and nothing says Exit', () => {
  const [app, file] = MENU.menuTemplate('darwin', true, {});
  assert.equal(labels(app)[0], 'About FrostSweep');
  assert.equal(labels(app).at(-1), 'Quit FrostSweep');
  assert.doesNotMatch(labels(file).join(), /xit/);
});

test('a menu item tells the page what was chosen, and only while the page can do it', async () => {
  const menu = {};
  const win = await openWindow({ menu });
  const item = id => menu.built.getMenuItemById(id);
  const on = () => MENU.MENU_COMMANDS.filter(id => item(id).enabled);
  assert.deepEqual(on(), [], 'nothing until the page says so');
  win.handlers['menu:enable'](from(win), ['about', 'choose-folder']);
  assert.deepEqual(on(), ['choose-folder', 'about']);
  item('choose-folder').click();
  assert.deepEqual(win.webContents.sent, [['menu', 'choose-folder']]);
  // The page has these keys itself, so one press never does a thing twice
  for (const id of MENU.MENU_COMMANDS) assert.equal(item(id).registerAccelerator, false, id);
  // Another page is on its way: it says anew what it can do
  const navigate = event => win.webContents.events['did-start-navigation'].forEach(fn => fn(event));
  navigate({ isMainFrame: true, isSameDocument: true });
  assert.equal(on().length, 2);
  navigate({ isMainFrame: true, isSameDocument: false });
  assert.deepEqual(on(), []);
  for (const bad of [['quit'], ['about', 1], 'about', null, undefined, {}, [['about']]]) {
    assert.throws(() => win.handlers['menu:enable'](from(win), bad), /not items of the menu/, JSON.stringify(bad));
  }
});

// --- Links, the settings folder and the version ---

test('only the two pages of package.json open, by name and never by address', async () => {
  const opened = [];
  const menu = {};
  const win = await openWindow({ menu, shell: { openExternal: async address => { opened.push(address); } } });
  const open = name => win.handlers['shell:openLink'](from(win), name);
  assert.equal(await open('source'), true);
  assert.equal(await open('problems'), true);
  const pages = ['https://github.com/dbeglaryan/FrostSweep', 'https://github.com/dbeglaryan/FrostSweep/issues'];
  assert.deepEqual(opened, pages);
  const help = menu.built.template.at(-1).submenu;
  help.find(i => i.label === 'Source code').click();
  help.find(i => i.label === 'Report a problem').click();
  await settle();
  assert.deepEqual(opened, [...pages, ...pages]);
  for (const bad of ['https://example.com/', pages[0], 'homepage', '__proto__', '', null, undefined, 1, {}, ['source']]) {
    assert.throws(() => open(bad), /no link with this name/, String(bad));
  }
  assert.equal(opened.length, 4);
});

test('an address in package.json that is not https does not open', () => {
  const { linkAddress } = require(path.join(DIST, 'links.js'));
  const file = path.join(root, 'package.json');
  for (const homepage of ['file:///C:/Windows/System32/calc.exe', 'http://example.com/', 'calc.exe', undefined]) {
    fs.writeFileSync(file, JSON.stringify({ homepage }));
    assert.equal(linkAddress('source', file), null, String(homepage));
    assert.equal(linkAddress('problems', file), null);
  }
  assert.equal(linkAddress('source', path.join(root, 'none.json')), null);
});

test('Open settings folder opens the user data folder, and the page cannot name another', async () => {
  const opened = [];
  const win = await openWindow({ isPackaged: true, shell: { openPath: async folder => { opened.push(folder); return opened.length > 1 ? 'no' : ''; } } });
  const event = { sender: win.webContents, senderFrame: { url: UI, parent: null } };
  const open = (...args) => win.handlers['shell:openSettingsFolder'](event, ...args);
  assert.equal(await open(), true);
  assert.equal(await open(), false, 'the system could not open it');
  assert.deepEqual(opened, Array(2).fill(path.join(root, 'userData') + path.sep));
  assert.throws(() => open('C:\\Windows'), /takes no arguments/);
  assert.equal(opened.length, 2);
});

test('About gets the version and the system, and nothing that names the person', async () => {
  const win = await openWindow();
  const real = Object.getOwnPropertyDescriptor(process, 'getSystemVersion');
  process.getSystemVersion ??= () => '15.1';
  try {
    const info = win.handlers['app:info'](from(win));
    assert.deepEqual(Object.keys(info), ['version', 'system']);
    assert.equal(info.version, '2.0.0');
    assert.match(info.system, new RegExp(`\\d.* \\(${process.arch}\\)$`));
    assert.ok(!info.system.includes(os.hostname()) && !info.system.includes(os.userInfo().username));
    assert.throws(() => win.handlers['app:info'](from(win), 'x'), /takes no arguments/);
  } finally {
    if (!real) delete process.getSystemVersion;
  }
});

test("each of these answers the app's own page only", async () => {
  const win = await openWindow({ python: { restartPython: () => assert.fail('restarted') } });
  const strangers = [
    { ...from(win), senderFrame: { url: 'https://example.com/', parent: null } }, { ...from(win), sender: {} },
    { ...from(win), senderFrame: null }, { ...from(win), senderFrame: { url: 'http://localhost:5173/', parent: {} } },
  ];
  for (const [channel, ...args] of [['app:info'], ['shell:openLink', 'source'], ['shell:openSettingsFolder'], ['service:restart'], ['menu:enable', []]]) {
    for (const event of strangers) assert.throws(() => win.handlers[channel](event, ...args), /Only the FrostSweep page/, channel);
  }
});

// --- Restarting the file service ---

// A backend that answers /api/job with these, one after the other, and then not at all. api is null
// once it is gone.
async function withBackend({ api = API, answers = [], start = async () => API } = {}) {
  const now = { api, restarts: 0, asked: 0, answers };
  const win = await openWindow({
    python: {
      getApiInfo: () => now.api,
      callBackend: async () => {
        now.asked += 1;
        const answer = now.answers.shift();
        if (!answer) throw new Error('no answer');
        return { json: async () => answer };
      },
      restartPython: async () => { now.restarts += 1; now.api = await start(); return now.api; },
    },
  });
  return { win, now, restart: (...args) => win.handlers['service:restart'](from(win), ...args) };
}
const idle = { id: null, kind: null, current: 0, total: null };

test('a file service that stopped starts again, once for two presses', async () => {
  const { now, restart } = await withBackend({ api: null });
  assert.deepEqual(await Promise.all([restart(), restart()]), ['restarted', 'restarted']);
  assert.deepEqual([now.restarts, now.asked], [1, 0]);
  assert.throws(() => restart('now'), /takes no arguments/);
});

test('a file service that still answers is left alone, also when its first answer is late', async () => {
  const { now, restart } = await withBackend({ answers: [null, idle] });
  assert.equal(await restart(), 'running');
  assert.equal(now.restarts, 0);
});

test('one that no longer answers is started again only if it moves no files', async () => {
  const quiet = await withBackend();
  assert.equal(await quiet.restart(), 'restarted');
  assert.equal(quiet.now.asked, 3, 'asked more than once');

  // It moved files when it was last heard. The page gives up on it, and it stays silent.
  const moving = await withBackend();
  const progress = value => moving.win.handlers['window:progress'](from(moving.win), value);
  progress(0);
  progress(null);
  await settle();
  assert.equal(await moving.restart(), 'moving');
  assert.equal(moving.now.restarts, 0);
  // Once its process is gone, nothing moves any more
  moving.now.api = null;
  assert.equal(await moving.restart(), 'restarted');

  // It said itself that the move is done, and hangs later
  const done = await withBackend({ answers: [idle] });
  done.win.handlers['window:progress'](from(done.win), 0.5);
  done.win.handlers['window:progress'](from(done.win), null);
  await settle();
  assert.equal(await done.restart(), 'restarted');
});

test('a file service that does not start again says so, and can be tried again', async () => {
  const error = console.error;
  console.error = () => {};
  try {
    let tries = 0;
    const { restart } = await withBackend({ api: null, start: async () => { tries += 1; if (tries === 1) throw new Error('no'); return API; } });
    assert.equal(await restart(), 'failed');
    assert.equal(await restart(), 'restarted');
  } finally {
    console.error = error;
  }
});

test('when the file service stops, the question says that no file is lost, and Restart does not load the page again', async () => {
  const asked = [];
  let crash;
  let restarts = 0;
  const error = console.error;
  console.error = () => {};
  try {
    const win = await openWindow({
      isPackaged: true,
      python: { startPython: async onCrash => { crash = onCrash; return API; }, restartPython: async () => { restarts += 1; return API; } },
      dialog: { showMessageBox: async (_win, box) => { asked.push(box); return { response: 0 }; } },
    });
    await settle();
    const loads = win.loaded.length;
    await crash('Traceback: C:\\Users\\sam');
    assert.deepEqual([asked[0].message, asked[0].detail, asked[0].buttons, asked[0].defaultId], [
      "FrostSweep's file service stopped.",
      'Your files are safe. If files were moving, the rest stay where they are, and you can put the moved ones back from History.',
      ['Restart file service', 'Quit'], 0,
    ]);
    assert.equal(restarts, 1);
    assert.deepEqual(win.webContents.sent, [['service:stopped']], 'the page is told at once');
    assert.equal(win.loaded.length, loads, 'changes that are not saved stay on the page');
  } finally {
    console.error = error;
  }
});

test('an app that cannot start says so in plain words, with what to do', async () => {
  const boxes = [];
  const error = console.error;
  console.error = () => {};
  try {
    await openWindow({
      isPackaged: true, python: { startPython: async () => { throw new Error('exit code 3 at C:\\x.py'); } },
      dialog: { showErrorBox: (...box) => boxes.push(box) },
    });
    await settle();
  } finally {
    console.error = error;
  }
  assert.deepEqual(boxes.map(([title]) => title), ['FrostSweep could not start']);
  assert.match(boxes[0][1], /^FrostSweep could not start its file service\.\n\nReinstall FrostSweep\./);
  assert.doesNotMatch(boxes[0][1], /exit code|backend/);
});
