import * as fs from 'fs';
import * as path from 'path';

// The only two pages FrostSweep opens in the browser. package.json holds their addresses, and the page
// names one of them, so no text on the page can ever choose where the browser goes.

export type LinkName = 'source' | 'problems';

const PACKAGE = path.join(__dirname, '..', '..', 'package.json');

/** The address of this page, or null when the name is not one of the two or its address is not https. */
export function linkAddress(name: unknown, file = PACKAGE): string | null {
  if (name !== 'source' && name !== 'problems') return null;
  try {
    const { homepage, bugs } = JSON.parse(fs.readFileSync(file, 'utf8')) as { homepage?: unknown; bugs?: { url?: unknown } };
    const url = new URL(String(name === 'source' ? homepage : bugs?.url));
    return url.protocol === 'https:' ? url.href : null;
  } catch {
    return null;
  }
}
