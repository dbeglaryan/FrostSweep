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
  /** Opens a folder the last run moved files into, and never a file. */
  openPath: (folder: string) => Promise<'opened' | 'gone' | 'cannot'>;
  /** How far files are, from 0 to 1, on the taskbar button, or null when they are done. */
  setProgress: (fraction: number | null) => Promise<void>;
  /** The full path of a file or folder dropped on the window, or null. */
  getPathForFile: (file: File) => string | null;
}

interface Window {
  electronAPI?: ElectronAPI;
}
