// The theme: follow the system, or always light or always dark. The choice is saved on this
// computer. public/theme-boot.js applies it before the first paint with the same rules; this module
// applies changes while the app runs and tells the desktop app, which colours the window and its
// native dialogs.

export type ThemeChoice = 'system' | 'light' | 'dark';
export type Theme = 'light' | 'dark';

export const THEME_KEY = 'frostsweep-theme';
export const THEME_CHOICES: readonly ThemeChoice[] = ['system', 'light', 'dark'];
const DARK_QUERY = '(prefers-color-scheme: dark)';

export function isThemeChoice(value: unknown): value is ThemeChoice {
  return THEME_CHOICES.includes(value as ThemeChoice);
}

/** The saved choice. With none, or when storage cannot be read, the app follows the system. */
export function readThemeChoice(storage?: Pick<Storage, 'getItem'>): ThemeChoice {
  try {
    // Even reading localStorage can throw when storage is blocked, so it happens in here.
    const saved = (storage ?? globalThis.localStorage)?.getItem(THEME_KEY);
    return isThemeChoice(saved) ? saved : 'system';
  } catch {
    return 'system';
  }
}

export function resolveTheme(choice: ThemeChoice, systemDark: boolean): Theme {
  if (choice === 'system') return systemDark ? 'dark' : 'light';
  return choice;
}

/** The words for the first choice name the system the app runs on, so nobody has to know what "system" means. */
export function systemChoiceLabel(platform: string): string {
  if (platform === 'win32') return 'Same as Windows';
  if (platform === 'darwin') return 'Same as macOS';
  return 'Same as the system';
}

/** Node's names for the system: from the desktop app, or guessed from the browser. */
export function currentPlatform(): string {
  const fromApp = window.electronAPI?.getPlatform();
  if (fromApp) return fromApp;
  const name = navigator.platform.toLowerCase();
  if (name.startsWith('win')) return 'win32';
  if (name.startsWith('mac')) return 'darwin';
  return 'linux';
}

function paintTheme(choice: ThemeChoice) {
  document.documentElement.dataset.theme = resolveTheme(choice, window.matchMedia(DARK_QUERY).matches);
}

function applyTheme(choice: ThemeChoice) {
  paintTheme(choice);
  // The page is coloured either way. If the desktop app does not answer, only its frame and native
  // dialogs keep their colours until the next start.
  window.electronAPI?.setTheme(choice).catch(() => {});
}

/** Save the choice and apply it at once. */
export function setThemeChoice(choice: ThemeChoice) {
  try {
    localStorage.setItem(THEME_KEY, choice);
  } catch {
    // Not saved, but still applied until FrostSweep closes.
  }
  applyTheme(choice);
}

/** Call once at start: applies the saved choice and follows the system while the choice is "system". */
export function startTheme() {
  applyTheme(readThemeChoice());
  // In the desktop app this also fires when a new choice reaches it: "system" can only be read
  // from the system once the app has stopped forcing light or dark.
  window.matchMedia(DARK_QUERY).addEventListener('change', () => {
    if (readThemeChoice() === 'system') paintTheme('system');
  });
}
