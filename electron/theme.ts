import * as fs from 'fs';
import * as path from 'path';

// The window's colours before the page paints. The page keeps the theme choice in its own storage
// and applies it before its first paint (frontend/public/theme-boot.js), but the window and the
// starting page appear earlier, so the main process keeps a copy of the choice in a small file.

export type ThemeChoice = 'system' | 'light' | 'dark';

const CHOICES: readonly string[] = ['system', 'light', 'dark'];

/** The page, its text and the frame around it in each theme: clear, text and shell in frontend/src/frost/tokens.json. */
export const THEME_COLORS = {
  light: { bg: '#FFFFFF', text: '#0C181E', shell: '#E2EBF0' },
  dark: { bg: '#000000', text: '#E8F0F4', shell: '#000000' },
} as const;

// The mark is one file, which the page shows as well: from the built page, or from its source in
// development. Compiled code runs from <root>/electron/dist.
const MARK_FILES = ['dist', 'public'].map(dir => path.join(__dirname, '..', '..', 'frontend', dir, 'icon.svg'));

/** The mark as SVG text, or nothing if it cannot be read: the words say enough. */
function mark(): string {
  for (const file of MARK_FILES) {
    try {
      return fs.readFileSync(file, 'utf8').replace('<svg ', '<svg width="48" height="48" aria-hidden="true" ');
    } catch {
      // Try the next one
    }
  }
  return '';
}

export function isThemeChoice(value: unknown): value is ThemeChoice {
  return typeof value === 'string' && CHOICES.includes(value);
}

/** The choice saved by the last setTheme. With none, or an unreadable file, the window follows the system. */
export function readSavedTheme(file: string): ThemeChoice {
  try {
    const saved: unknown = JSON.parse(fs.readFileSync(file, 'utf8'))?.theme;
    return isThemeChoice(saved) ? saved : 'system';
  } catch {
    return 'system';
  }
}

export function saveTheme(file: string, choice: ThemeChoice): void {
  fs.writeFileSync(file, `${JSON.stringify({ theme: choice })}\n`);
}

/** The window background, so the window never shows white before a dark page. */
export function windowBackground(dark: boolean): string {
  return dark ? THEME_COLORS.dark.bg : THEME_COLORS.light.bg;
}

/** The title bar of Windows, in the colour of the top bar right under it. */
export function titleBarColor(dark: boolean): string {
  return dark ? THEME_COLORS.dark.shell : THEME_COLORS.light.shell;
}

/**
 * The page shown until the file service answers. It follows prefers-color-scheme, which the main
 * process sets from the saved choice through nativeTheme.themeSource before the window opens. It is up
 * for a moment only, so it uses the fonts of the system.
 */
export function startingPage(): string {
  const { light, dark } = THEME_COLORS;
  const html = '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>FrostSweep</title>'
    + '<meta name="color-scheme" content="light dark"><style>'
    + `html{color-scheme:light;background:${light.bg};color:${light.text}}`
    + `@media (prefers-color-scheme:dark){html{color-scheme:dark;background:${dark.bg};color:${dark.text}}}`
    + 'body{margin:0;height:100vh;display:grid;place-content:center;justify-items:center;gap:16px;'
    + 'font:400 .875rem/1.25rem "Segoe UI Variable Text","Segoe UI",system-ui,-apple-system,'
    + 'BlinkMacSystemFont,"Helvetica Neue",Arial,sans-serif}p{margin:0}'
    + '</style></head><body>'
    + mark()
    + '<p>Starting FrostSweep\u2026</p></body></html>';
  return `data:text/html;charset=utf-8,${encodeURIComponent(html)}`;
}
