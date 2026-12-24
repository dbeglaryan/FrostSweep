import { contextBridge, ipcRenderer, webUtils } from 'electron';

contextBridge.exposeInMainWorld('electronAPI', {
  openFolderDialog: () => ipcRenderer.invoke('dialog:openFolder'),
  openSaveDialog: (defaultName: string, fileTypes: { name: string; extensions: string[] }[]) =>
    ipcRenderer.invoke('dialog:openSave', defaultName, fileTypes),
  // Where the backend answers and the secret it asks for. Main gives them to the app's page only.
  getApiInfo: () => ipcRenderer.invoke('get-api-info'),
  getPlatform: () => process.platform,
  // The main process accepts only 'system', 'light' or 'dark'.
  setTheme: (choice: string) => ipcRenderer.invoke('theme:set', choice),
  // Downloads and Desktop, for the welcome page. Nothing from the page is passed on.
  getKnownFolders: () => ipcRenderer.invoke('folders:known'),
  // Shows a file in its folder, and never opens it. The main process checks the path itself.
  showInFolder: (path: string) => ipcRenderer.invoke('shell:showInFolder', path),
  // Opens a folder the last run moved files into. The main process checks the path itself.
  openPath: (folder: string) => ipcRenderer.invoke('shell:openFolder', folder),
  // How far files are, from 0 to 1, for the taskbar button, or null when they are done.
  setProgress: (fraction: number | null) => ipcRenderer.invoke('window:progress', fraction),
  // The path of a folder dropped on the window, or null. It stays in this process and only reads
  // the path the drop already carries: it opens nothing.
  getPathForFile: (file: unknown): string | null => {
    try {
      const found = webUtils.getPathForFile(file as Parameters<typeof webUtils.getPathForFile>[0]);
      return typeof found === 'string' && found !== '' ? found : null;
    } catch {
      return null;  // not a dropped file
    }
  },
});
