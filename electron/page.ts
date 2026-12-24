import * as path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';

// Which address is the app's own page. The window may show no other one, and only that page is told
// the secret of the backend.

// Compiled code runs from <root>/electron/dist, so the project root is two folders up.
export const UI_FILE = path.join(__dirname, '..', '..', 'frontend', 'dist', 'index.html');
// The address to load it by. Electron's loadFile leaves a percent sign in a folder's name as it is, so
// in '100% apps' the page would have an address that cannot be read back as a path, and isAppPage
// would refuse the app's own page.
export const UI_URL = pathToFileURL(UI_FILE).href;
export const DEV_URL = 'http://localhost:5173';

/**
 * Whether an address is the app's page: its one file when packaged, the page server in development.
 * The part after ? or # does not matter.
 */
export function isAppPage(address: string, packaged: boolean): boolean {
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    return false;
  }
  if (!packaged) return url.origin === DEV_URL;
  if (url.protocol !== 'file:') return false;
  try {
    // As a path, because one path has several spellings as an address, such as %20 for a space.
    const file = fileURLToPath(url);
    return process.platform === 'win32' ? file.toLowerCase() === UI_FILE.toLowerCase() : file === UI_FILE;
  } catch {
    return false;  // such as a computer name in the address, on macOS and Linux
  }
}
