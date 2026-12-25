import { app, BrowserWindow, ipcMain, dialog, Menu, nativeTheme, shell, type IpcMainInvokeEvent } from 'electron';
import * as os from 'os';
import * as path from 'path';
import { knownFolders } from './folders';
import { linkAddress } from './links';
import { isMenuCommand, MENU_COMMANDS, menuTemplate } from './menu';
import { DEV_URL, UI_URL, isAppPage } from './page';
import { callBackend, getApiInfo, restartPython, startPython, stopPython, type ApiInfo } from './python';
import { openFolder } from './open';
import { showInFolder } from './show';
import { isThemeChoice, readSavedTheme, saveTheme, startingPage, titleBarColor, windowBackground, type ThemeChoice } from './theme';

// Must match the application-name meta tag in frontend/index.html
const UI_MARKER = '<meta name="application-name" content="FrostSweep"';

let mainWindow: BrowserWindow | null = null;
let quitting = false;
let themeChoice: ThemeChoice = 'system';

// Keep development settings apart from those of an installed copy.
if (!app.isPackaged) {
  app.setPath('userData', `${app.getPath('userData')}-dev`);
}

const themeFile = () => path.join(app.getPath('userData'), 'theme.json');

// Windows can paint title bars in the accent colour of the person, a bright bar over a black page. So
// the bar gets the colour of the page's own frame, active or not. A contrast theme keeps its own colours.
const titleBar = () => (nativeTheme.shouldUseHighContrastColors ? null : titleBarColor(nativeTheme.shouldUseDarkColors));

function paintWindow() {
  mainWindow?.setBackgroundColor(windowBackground(nativeTheme.shouldUseDarkColors));
  if (process.platform === 'win32') mainWindow?.setAccentColor(titleBar());
}

// The page saves the choice itself and sends it on every start and every change.
ipcMain.handle('theme:set', (_event, choice: unknown) => {
  if (!isThemeChoice(choice)) throw new Error('The theme must be system, light or dark.');
  // Native dialogs and the page's prefers-color-scheme follow this too.
  nativeTheme.themeSource = choice;
  paintWindow();
  if (choice === themeChoice) return;
  themeChoice = choice;
  try {
    saveTheme(themeFile(), choice);
  } catch (err) {
    // The theme still applies now. The next start opens in the colours of the old choice first.
    console.error(`FrostSweep: could not save the theme. ${err instanceof Error ? err.message : err}`);
  }
});

// Register IPC handlers once at module level (not per-window)
ipcMain.handle('dialog:openFolder', async () => {
  if (!mainWindow) return null;
  const result = await dialog.showOpenDialog(mainWindow, {
    properties: ['openDirectory'],
  });
  return result.canceled ? null : result.filePaths[0];
});

ipcMain.handle('dialog:openSave', async (_event, defaultName: string, fileTypes: { name: string; extensions: string[] }[]) => {
  if (!mainWindow) return null;
  const result = await dialog.showSaveDialog(mainWindow, {
    defaultPath: defaultName,
    filters: fileTypes,
  });
  return result.canceled ? null : result.filePath;
});

/** Whether a message comes from the app's own page, in the app's own window, and not from a frame in it. */
function isFromAppPage({ sender, senderFrame }: IpcMainInvokeEvent): boolean {
  return mainWindow !== null && sender === mainWindow.webContents
    // null once the page that asked is gone
    && !!senderFrame && senderFrame.parent === null && isAppPage(senderFrame.url, app.isPackaged);
}

// Where the backend answers and its secret, or null while none runs. Whoever has the secret can move
// files, so no other page gets it.
ipcMain.handle('get-api-info', event => {
  if (!isFromAppPage(event)) throw new Error('Only the FrostSweep page may ask for this.');
  return getApiInfo();
});

// Downloads and Desktop for the welcome page, with the service that syncs each. The page sends
// nothing here, so nothing it sends can name a path: this only returns the paths the system gives.
ipcMain.handle('folders:known', (_event, ...args: unknown[]) => {
  if (args.length > 0) throw new Error('folders:known takes no arguments.');
  return knownFolders(name => app.getPath(name), process.env, process.platform);
});

// Shows a file of the Duplicates page in its folder. It never opens the file.
ipcMain.handle('shell:showInFolder', (event, file: unknown) => {
  if (!isFromAppPage(event)) throw new Error('Only the FrostSweep page may ask for this.');
  return showInFolder(file, process.platform, found => shell.showItemInFolder(found));
});

// The folders that the rules send files to, as the backend has them, once there is a run in the history.
async function ruleFolders(): Promise<unknown[]> {
  const api = getApiInfo();
  if (api === null) return [];
  const read = async <T>(route: string) => (await callBackend(api, route)).json() as Promise<T>;
  const { runs } = await read<{ runs?: unknown[] }>('/api/history?limit=1');
  if (!runs?.length) return [];
  const { config, categories } = await read<{ config: Record<string, unknown>; categories: string[] }>('/api/config');
  return categories.map(name => config[`${name}_location`]);
}

// Opens a folder of the receipt. It never opens a file.
ipcMain.handle('shell:openFolder', (event, folder: unknown) => {
  if (!isFromAppPage(event)) throw new Error('Only the FrostSweep page may ask for this.');
  return openFolder(folder, process.platform, ruleFolders, found => shell.openPath(found));
});

// How far files are, on the taskbar button. When they are done while the window is in the background,
// the button flashes, until the person comes back.
let barShown = false;
// The secret of the backend that moved files when it was last heard, until it says that it is done.
let movedBy: string | null = null;
ipcMain.handle('window:progress', (event, fraction: unknown) => {
  if (!isFromAppPage(event)) throw new Error('Only the FrostSweep page may ask for this.');
  if (fraction !== null && !(typeof fraction === 'number' && fraction >= 0 && fraction <= 1)) {
    throw new Error('The progress must be a number from 0 to 1, or null.');
  }
  const win = mainWindow;
  if (!win || win.isDestroyed()) return;
  if (fraction !== null) {
    barShown = true;
    movedBy = getApiInfo()?.token ?? null;
    win.setProgressBar(fraction);
    return;
  }
  if (!barShown) return;
  barShown = false;
  // The page gives up on a backend that does not answer, so only the backend itself can say this
  const api = getApiInfo();
  if (api !== null && movedBy === api.token) {
    movingJob(api).then(job => { if (job === null && movedBy === api.token) movedBy = null; }, () => {});
  }
  win.setProgressBar(-1); // takes the bar away
  if (!win.isFocused()) {
    win.flashFrame(true);
    win.once('focus', () => { if (!win.isDestroyed()) win.flashFrame(false); });
  }
});

// The version and the system, for About. Nothing here says who or where the person is.
ipcMain.handle('app:info', (event, ...args: unknown[]) => {
  if (!isFromAppPage(event)) throw new Error('Only the FrostSweep page may ask for this.');
  if (args.length > 0) throw new Error('app:info takes no arguments.');
  const system = process.platform === 'win32' ? `${os.version()} ${os.release()}`
    : process.platform === 'darwin' ? `macOS ${process.getSystemVersion()}` : `${os.type()} ${os.release()}`;
  return { version: app.getVersion(), system: `${system} (${process.arch})` };
});

async function openLink(name: unknown): Promise<boolean> {
  const address = linkAddress(name);
  if (address === null) return false;
  try {
    await shell.openExternal(address);
    return true;
  } catch (err) {
    console.error(`FrostSweep: could not open the browser. ${err instanceof Error ? err.message : err}`);
    return false;
  }
}

// Opens one of the two pages of the project, by its name. The page never gives an address.
ipcMain.handle('shell:openLink', (event, name: unknown) => {
  if (!isFromAppPage(event)) throw new Error('Only the FrostSweep page may ask for this.');
  if (name !== 'source' && name !== 'problems') throw new Error('There is no link with this name.');
  return openLink(name);
});

// The folder with the rules and the history. With a slash at the end it can only be a folder.
const openSettingsFolder = async () => await shell.openPath(path.join(app.getPath('userData'), path.sep)) === '';

ipcMain.handle('shell:openSettingsFolder', (event, ...args: unknown[]) => {
  if (!isFromAppPage(event)) throw new Error('Only the FrostSweep page may ask for this.');
  if (args.length > 0) throw new Error('shell:openSettingsFolder takes no arguments.');
  return openSettingsFolder();
});

function enableMenu(commands: readonly unknown[]) {
  const menu = Menu.getApplicationMenu();
  for (const id of MENU_COMMANDS) {
    const item = menu?.getMenuItemById(id);
    if (item) item.enabled = commands.includes(id);
  }
}

// The page says which items it can do something with now, such as none while files move.
ipcMain.handle('menu:enable', (event, commands: unknown) => {
  if (!isFromAppPage(event)) throw new Error('Only the FrostSweep page may ask for this.');
  if (!Array.isArray(commands) || !commands.every(isMenuCommand)) throw new Error('These are not items of the menu.');
  enableMenu(commands);
});

/** What came of asking for a new file service. 'running': it answers after all. 'moving': files may be on their way. */
type Restarted = 'restarted' | 'running' | 'moving' | 'failed';

let restarting: Promise<Restarted> | null = null;

/** Start the file service again, but only once it has stopped, or no longer answers and moves no files. */
function restartService(): Promise<Restarted> {
  restarting ??= restart().finally(() => { restarting = null; });
  return restarting;
}

async function restart(): Promise<Restarted> {
  const api = getApiInfo();
  if (api !== null) {
    // One answer that is late says nothing: a busy computer or a drive that wakes up takes a while
    for (let i = 0; i < 3; i += 1) {
      try {
        movedBy = await movingJob(api) === null ? null : api.token;
        return 'running';
      } catch {
        await new Promise(resolve => setTimeout(resolve, 300));
      }
    }
    // Still in memory and silent. It may be in the middle of a file, on a drive that hangs.
    if (getApiInfo()?.token === api.token && movedBy === api.token) return 'moving';
  }
  try {
    await restartPython(onBackendCrash);
    return 'restarted';
  } catch (err) {
    console.error(`FrostSweep: the backend did not start again. ${err instanceof Error ? err.message : err}`);
    return 'failed';
  }
}

ipcMain.handle('service:restart', (event, ...args: unknown[]) => {
  if (!isFromAppPage(event)) throw new Error('Only the FrostSweep page may ask for this.');
  if (args.length > 0) throw new Error('service:restart takes no arguments.');
  return restartService();
});

/** The technical reason goes to the console, and in development into the message too. */
function failAndQuit(message: string, err: unknown, hint: string) {
  const reason = err instanceof Error ? err.message : String(err);
  console.error(`FrostSweep: ${message} ${reason}`);
  dialog.showErrorBox('FrostSweep could not start', [message, ...(app.isPackaged ? [] : [reason]), hint].filter(Boolean).join('\n\n'));
  app.quit();
}

const NO_SERVICE = 'FrostSweep could not start its file service.';

function backendHint(): string {
  return app.isPackaged
    ? 'Reinstall FrostSweep. If this continues, check that your antivirus did not remove a part of it.'
    : 'Check that Python 3.10+ and backend/requirements.txt are installed. Set FROSTSWEEP_PYTHON to use a specific interpreter.';
}

async function onBackendCrash(detail: string) {
  console.error(`FrostSweep: the backend stopped. ${detail}`);
  if (!mainWindow) return;
  // The page may be waiting for nothing, and would find out only with its next request
  mainWindow.webContents.send('service:stopped');
  const { response } = await dialog.showMessageBox(mainWindow, {
    type: 'error',
    title: 'FrostSweep',
    message: "FrostSweep's file service stopped.",
    detail: 'Your files are safe. If files were moving, the rest stay where they are, and you can put the moved ones back from History.',
    buttons: ['Restart file service', 'Quit'],
    defaultId: 0,
    cancelId: 1,
    noLink: true,
  });
  if (response !== 0) {
    app.quit();
    return;
  }
  if (!mainWindow) return;
  // The page asks for the new address and secret by itself, reads its rules if it had none yet, and
  // makes its plan again. So it is not loaded again, which would drop changes that are not saved.
  if (await restartService() === 'failed' && mainWindow) {
    failAndQuit(NO_SERVICE, 'The backend did not start again.', backendHint());
  }
}

async function loadUi(win: BrowserWindow) {
  if (app.isPackaged) {
    await win.loadURL(UI_URL);
    return;
  }
  const html = await fetch(DEV_URL).then(res => res.text(), () => {
    throw new Error(`Nothing answers at ${DEV_URL}. Start the app with "npm run dev".`);
  });
  // Another Vite project may hold this port. Do not give it our preload bridge.
  if (!html.includes(UI_MARKER)) {
    throw new Error(`${DEV_URL} is serving another project. Stop it, then run "npm run dev".`);
  }
  await win.loadURL(DEV_URL);
}

async function showUi(win: BrowserWindow) {
  try {
    await loadUi(win);
  } catch (err) {
    if (!win.isDestroyed()) failAndQuit('FrostSweep could not open its window.', err, app.isPackaged ? 'Reinstall FrostSweep.' : '');
  }
}

interface Job { id: string | null; kind: string | null; current: number; total: number | null }

/** The job that moves files or puts them back now, or null. Looking for copies or through a folder changes nothing. */
async function movingJob(api: ApiInfo): Promise<Job & { id: string } | null> {
  const job = await (await callBackend(api, '/api/job')).json() as Job;
  return job.id !== null && (job.kind === 'organize' || job.kind === 'undo') ? { ...job, id: job.id } : null;
}

/** The question when the window is closed while files move or go back. */
function stopQuestion({ kind, current, total }: Job) {
  const undo = kind === 'undo';
  // The file it has come to is not done yet
  const done = current > 0 && total !== null ? `${current - 1} of ${total} files are done. ` : '';
  return {
    type: 'warning' as const,
    title: 'FrostSweep',
    message: undo ? 'Stop putting files back and close FrostSweep?' : 'Stop moving and close FrostSweep?',
    detail: `${done}FrostSweep will finish the current file, then close. `
      + (undo ? 'You can put the other files back later from History.' : 'You can put the moved files back later from History.'),
    buttons: [undo ? 'Keep going' : 'Keep moving', 'Stop and close'],
    defaultId: 0,
    cancelId: 0,
    noLink: true,
  };
}

/**
 * Tell the job to stop, and wait until it has ended: the file on its way is finished first. When no
 * answer comes for a while, giveUp says whether to stop waiting.
 */
async function stopJob(api: ApiInfo, id: string, giveUp: () => Promise<boolean>) {
  for (let missed = 0; ;) {
    // Another address or secret means that this backend is gone, and its job with it
    if (getApiInfo()?.token !== api.token) return;
    try {
      // Asked each time: a call that got no answer may not have reached the backend
      const { cancelled } = await (await callBackend(api, '/api/job/cancel', { id })).json() as { cancelled: boolean };
      if (!cancelled) return; // it is not running any more
      missed = 0;
    } catch {
      missed += 1;
      if (missed % 5 === 0 && await giveUp()) return;
    }
    await new Promise(resolve => setTimeout(resolve, 200));
  }
}

async function createWindow() {
  // Before the window exists, so it opens in the right colours and never flashes white.
  themeChoice = readSavedTheme(themeFile());
  nativeTheme.themeSource = themeChoice;
  const win = new BrowserWindow({
    width: 1100,
    height: 800,
    // The page has a layout for a narrow window down to this size
    minWidth: 400,
    minHeight: 500,
    // Hidden until Alt is pressed, so the page has the room
    autoHideMenuBar: true,
    title: 'FrostSweep',
    backgroundColor: windowBackground(nativeTheme.shouldUseDarkColors),
    ...(process.platform === 'win32' ? { accentColor: titleBar() ?? undefined } : {}),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      devTools: !app.isPackaged,
    },
  });
  mainWindow = win;
  // A page that loads says anew what it can do
  win.webContents.on('did-start-navigation', event => {
    if (event.isMainFrame && !event.isSameDocument) enableMenu([]);
  });
  // The window shows the app's page and nothing else: no link, dropped file or script can take it to
  // another page, which would then have the preload bridge. Loads that main starts do not come here.
  win.webContents.on('will-frame-navigate', event => {
    if (!event.isMainFrame || !isAppPage(event.url, app.isPackaged)) event.preventDefault();
  });
  win.webContents.on('will-redirect', event => {
    if (!isAppPage(event.url, app.isPackaged)) event.preventDefault();
  });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.on('closed', () => {
    if (mainWindow === win) enableMenu([]);
    if (mainWindow === win) mainWindow = null;
  });
  // The window shows the page's title, which says where the person is and what FrostSweep is doing.
  // A page without a title of its own would show its file name, so the window keeps the one it has.
  win.on('page-title-updated', (event, title, explicitSet) => {
    if (!explicitSet || !title.trim()) event.preventDefault();
  });

  // While files move or go back, closing asks first. Then the job stops after the file on its way, and
  // the window closes once it has.
  let closing = false;
  let stopping = false;
  let asking = false;
  const ask = async (question: Electron.MessageBoxOptions) => (await dialog.showMessageBox(win, question)).response === 1;
  // A big file, or a drive that does not answer, can take long. No file is lost either way: its
  // original stays until the copy is checked, and the next start looks at what was left.
  // One question at a time, however often the person presses close.
  let waiting: Promise<boolean> | null = null;
  const closeNow = async () => closing || win.isDestroyed() || (waiting ??= ask({
    type: 'warning', title: 'FrostSweep', message: 'FrostSweep is finishing the current file.',
    detail: 'It closes as soon as that file is done. If you close it now, FrostSweep checks that file when it starts again. No file is lost.',
    buttons: ['Wait', 'Close now'], defaultId: 0, cancelId: 0, noLink: true,
  }).finally(() => { waiting = null; }));
  // The job of a backend that answered too late, once it does answer, or null when there is nothing to wait for.
  const lateJob = async (api: ApiInfo) => {
    for (let missed = 1; !closing && getApiInfo()?.token === api.token; missed += 1) {
      try {
        return await movingJob(api);
      } catch {
        if (missed % 5 === 0 && await closeNow()) return null;
        await new Promise(resolve => setTimeout(resolve, 200));
      }
    }
    return null;
  };
  const leave = () => {
    if (closing) return;
    closing = true;
    // preventDefault above also cancelled a quit (Cmd+Q), so ask for it again.
    if (quitting) app.quit();
    else if (!win.isDestroyed()) win.close();
  };
  win.on('close', event => {
    const api = getApiInfo();
    if (closing || api === null) return; // no backend running, so nothing is being moved
    event.preventDefault();
    (async () => {
      if (stopping) {
        if (await closeNow()) leave();
        return;
      }
      // No answer means that nothing is running, unless this backend moved files when it was last heard.
      // Then it is only late, as on a slow drive, and closing now would end it in the middle of a file.
      let late = false;
      let job = await movingJob(api).catch(() => {
        late = getApiInfo()?.token === api.token && movedBy === api.token;
        return null;
      });
      if (closing || stopping) return; // answered meanwhile, by an earlier press
      if ((job || late) && !win.isDestroyed()) {
        if (asking) return; // the question is on screen already
        asking = true;
        const question = stopQuestion(job ?? { id: null, kind: null, current: 0, total: null });
        const stop = await ask(question).finally(() => { asking = false; });
        if (!stop) {
          quitting = false;
          return;
        }
        stopping = true;
        job ??= await lateJob(api);
        if (job) await stopJob(api, job.id, closeNow);
      }
      leave();
    })();
  });

  win.loadURL(startingPage()).catch(() => {});

  try {
    await startPython(onBackendCrash);
  } catch (err) {
    if (!win.isDestroyed()) failAndQuit(NO_SERVICE, err, backendHint());
    return;
  }
  if (win.isDestroyed()) return;

  await showUi(win);
}

// One window, one backend. A second start brings the first window forward.
if (app.requestSingleInstanceLock()) {
  app.on('second-instance', () => {
    if (mainWindow?.isMinimized()) mainWindow.restore();
    mainWindow?.focus();
  });
  app.whenReady().then(() => {
    // With "system", the window follows when Windows or macOS switches between light and dark.
    nativeTheme.on('updated', paintWindow);
    Menu.setApplicationMenu(Menu.buildFromTemplate(menuTemplate(process.platform, app.isPackaged, {
      send: command => { if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('menu', command); },
      openSettingsFolder: () => { void openSettingsFolder(); },
      openLink: name => { void openLink(name); },
    })));
    return createWindow();
  });
} else {
  app.quit();
}

app.on('window-all-closed', () => {
  stopPython();
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

// before-quit comes before the close question, so the backend must still run there.
app.on('before-quit', () => {
  quitting = true;
});

app.on('will-quit', () => {
  stopPython();
  // Electron can stay in memory for a while after this. Holding the lock until then
  // would make a new start quit at once, with no window left to bring forward.
  app.releaseSingleInstanceLock();
});

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) {
    createWindow();
  }
});
