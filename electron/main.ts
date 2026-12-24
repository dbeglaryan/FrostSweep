import { app, BrowserWindow, ipcMain, dialog, nativeTheme, shell, type IpcMainInvokeEvent } from 'electron';
import * as path from 'path';
import { knownFolders } from './folders';
import { DEV_URL, UI_URL, isAppPage } from './page';
import { callBackend, getApiInfo, startPython, stopPython } from './python';
import { showInFolder } from './show';
import { isThemeChoice, readSavedTheme, saveTheme, startingPage, windowBackground, type ThemeChoice } from './theme';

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

function paintWindow() {
  mainWindow?.setBackgroundColor(windowBackground(nativeTheme.shouldUseDarkColors));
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

function failAndQuit(title: string, err: unknown, hint = '') {
  const reason = err instanceof Error ? err.message : String(err);
  console.error(`FrostSweep: ${title}. ${reason}`);
  dialog.showErrorBox(`FrostSweep: ${title}`, hint ? `${reason}\n\n${hint}` : reason);
  app.quit();
}

function backendHint(): string {
  return app.isPackaged
    ? 'Reinstall FrostSweep. If this continues, check that your antivirus did not remove the backend.'
    : 'Check that Python 3.10+ and backend/requirements.txt are installed. Set FROSTSWEEP_PYTHON to use a specific interpreter.';
}

async function onBackendCrash(detail: string) {
  if (!mainWindow) return;
  const { response } = await dialog.showMessageBox(mainWindow, {
    type: 'error',
    title: 'FrostSweep',
    message: 'The FrostSweep backend stopped unexpectedly.',
    detail: `${detail}\n\nIf files were being moved, check the folder before you run it again.\n\nRestarting loads the page again. Unsaved settings are lost. Undo still works.`,
    buttons: ['Restart backend', 'Quit'],
    defaultId: 0,
    cancelId: 1,
    noLink: true,
  });
  if (response !== 0) {
    app.quit();
    return;
  }
  const win = mainWindow;
  if (!win) return;
  try {
    await startPython(onBackendCrash);
  } catch (err) {
    if (!win.isDestroyed()) failAndQuit('backend failed', err, backendHint());
    return;
  }
  // Load the page again: if the backend died before the page read its settings, the list is
  // empty, and saving it would delete every other category.
  if (!win.isDestroyed()) await showUi(win);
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
    if (!win.isDestroyed()) failAndQuit('UI failed', err);
  }
}

async function createWindow() {
  // Before the window exists, so it opens in the right colours and never flashes white.
  themeChoice = readSavedTheme(themeFile());
  nativeTheme.themeSource = themeChoice;
  const win = new BrowserWindow({
    width: 1100,
    height: 800,
    // The page has a layout for a narrow window down to this size (section 10 of the design)
    minWidth: 400,
    minHeight: 500,
    // Hidden until Alt is pressed, so the page has the room
    autoHideMenuBar: true,
    title: 'FrostSweep',
    backgroundColor: windowBackground(nativeTheme.shouldUseDarkColors),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  mainWindow = win;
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
    if (mainWindow === win) mainWindow = null;
  });
  // The window shows the page's title, which says where the person is and what FrostSweep is doing.
  // A page without a title of its own would show its file name, so the window keeps the one it has.
  win.on('page-title-updated', (event, title, explicitSet) => {
    if (!explicitSet || !title.trim()) event.preventDefault();
  });

  // Files survive a kill in the middle of a run, but the run stops half way, so ask first.
  let closing = false;
  win.on('close', event => {
    const api = getApiInfo();
    if (closing || api === null) return; // no backend running, so nothing is being moved
    event.preventDefault();
    (async () => {
      let busy = false;
      try {
        // Looking through a folder or for copies changes nothing, so only these two are asked about.
        const { kind } = await (await callBackend(api, '/api/job')).json() as { kind: string | null };
        busy = kind === 'organize' || kind === 'undo';
      } catch {
        // Backend gone: nothing is running
      }
      if (busy && !win.isDestroyed()) {
        const { response } = await dialog.showMessageBox(win, {
          type: 'warning',
          message: 'FrostSweep is still moving files.',
          detail: 'If you close now, the rest of the files stay where they are. You can undo the moved ones later.',
          buttons: ['Keep open', 'Close anyway'],
          defaultId: 0,
          cancelId: 0,
        });
        if (response === 0) {
          quitting = false;
          return;
        }
      }
      closing = true;
      // preventDefault above also cancelled a quit (Cmd+Q), so ask for it again.
      if (quitting) app.quit();
      else if (!win.isDestroyed()) win.close();
    })();
  });

  win.loadURL(startingPage()).catch(() => {});

  try {
    await startPython(onBackendCrash);
  } catch (err) {
    if (!win.isDestroyed()) failAndQuit('backend failed', err, backendHint());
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
