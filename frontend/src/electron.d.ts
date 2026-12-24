interface ElectronAPI {
  openFolderDialog: () => Promise<string | null>;
  openSaveDialog: (defaultName: string, fileTypes: { name: string; extensions: string[] }[]) => Promise<string | null>;
  getApiPort: () => Promise<number | null>;
  getPlatform: () => string;
  /** Colours the window and its native dialogs, and keeps the choice for the next start. */
  setTheme: (choice: 'system' | 'light' | 'dark') => Promise<void>;
}

interface Window {
  electronAPI?: ElectronAPI;
}
