import { app, BrowserWindow, ipcMain, dialog } from 'electron';
import * as path from 'path';
import { getApiPort, startPython, stopPython } from './python';

const DEV_URL = 'http://localhost:5173';
// Compiled code runs from <root>/electron/dist, so the project root is two folders up.
const UI_FILE = path.join(__dirname, '..', '..', 'frontend', 'dist', 'index.html');
// Must match the application-name meta tag in frontend/index.html
const UI_MARKER = '<meta name="application-name" content="FrostSweep"';
const STARTING_PAGE = 'data:text/html;charset=utf-8,' + encodeURIComponent(
  '<title>FrostSweep</title><body style="display:grid;place-items:center;height:95vh;'
  + 'font:16px system-ui;background:#0f172a;color:#cbd5e1">Starting FrostSweep...</body>');

let mainWindow: BrowserWindow | null = null;
let quitting = false;

// Keep development settings apart from those of an installed copy.
if (!app.isPackaged) {
  app.setPath('userData', `${app.getPath('userData')}-dev`);
}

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

ipcMain.handle('get-api-port', () => getApiPort());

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
    await win.loadFile(UI_FILE);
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
  const win = new BrowserWindow({
    width: 1100,
    height: 800,
    minWidth: 800,
    minHeight: 600,
    title: 'FrostSweep',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  mainWindow = win;
  win.on('closed', () => {
    if (mainWindow === win) mainWindow = null;
  });

  // Files survive a kill in the middle of a run, but the run stops half way, so ask first.
  let closing = false;
  win.on('close', event => {
    const port = getApiPort();
    if (closing || port === null) return; // no backend running, so nothing is being moved
    event.preventDefault();
    (async () => {
      let busy = false;
      try {
        const res = await fetch(`http://127.0.0.1:${port}/api/undo`, { signal: AbortSignal.timeout(2000) });
        busy = (await res.json() as { busy: boolean }).busy;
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

  win.loadURL(STARTING_PAGE).catch(() => {});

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
  app.whenReady().then(createWindow);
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
