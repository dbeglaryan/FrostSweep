interface KnownFolderInfo {
  path: string;
  synced: string | null;  // the service that syncs it, such as "OneDrive", or null
}

interface ElectronAPI {
  openFolderDialog: () => Promise<string | null>;
  openSaveDialog: (defaultName: string, fileTypes: { name: string; extensions: string[] }[]) => Promise<string | null>;
  /** Where the file service answers and the secret it asks for, or null while it does not run. */
  getApiInfo: () => Promise<{ url: string; token: string } | null>;
  getPlatform: () => string;
  /** Colours the window and its native dialogs, and keeps the choice for the next start. */
  setTheme: (choice: 'system' | 'light' | 'dark') => Promise<void>;
  /** Downloads and Desktop on this computer, each with the service that syncs it. */
  getKnownFolders: () => Promise<{ downloads: KnownFolderInfo | null; desktop: KnownFolderInfo | null }>;
  /** Opens the folder of a file with the file selected. The answer says if it could: 'gone' when nothing is there. */
  showInFolder: (path: string) => Promise<'shown' | 'gone' | 'cannot'>;
  /** Opens a folder a run moved files into, and never a file. */
  openPath: (folder: string) => Promise<'opened' | 'gone' | 'cannot'>;
  /** How far files are, from 0 to 1, on the taskbar button, or null when they are done. */
  setProgress: (fraction: number | null) => Promise<void>;
  /** The version of the app, and the name and version of the system it runs on. */
  getAppInfo: () => Promise<{ version: string; system: string }>;
  /**
   * Starts the file service again once it has stopped or no longer answers. 'running': it answers
   * after all. 'moving': it does not answer and may be moving files, so it is left alone.
   */
  restartService: () => Promise<'restarted' | 'running' | 'moving' | 'failed'>;
  /** Hears that the file service stopped by itself. Gives the way to stop listening. */
  onServiceStopped: (listener: () => void) => () => void;
  /** Opens the project page or its list of problems in the browser. False when it could not. */
  openExternal: (name: 'source' | 'problems') => Promise<boolean>;
  /** Opens the folder with the rules and the history. False when it could not. */
  openSettingsFolder: () => Promise<boolean>;
  /** Hears what is chosen in the menu bar. Gives the way to stop. */
  onMenu: (listener: (command: string) => void) => () => void;
  /** Which items of the menu bar the page can do something with now. */
  setMenu: (commands: string[]) => Promise<void>;
  /** The full path of a file or folder dropped on the window, or null. */
  getPathForFile: (file: File) => string | null;
}

interface Window {
  electronAPI?: ElectronAPI;
}
