// What About and Settings say of the app: its version, that of the file service, and the details for
// a problem report.
//
// Runtime imports name the .ts file, so the unit tests can load this module in Node.
import { versionProblem, type Problem } from './errors.ts';
import { plural } from './format.ts';

export interface AppInfo {
  app: string | null;      // null in a browser, which has no app
  service: string | null;  // null while the file service does not answer
  system: string | null;
}

/** The notice when the app and the file service are not the same version, or null. */
export function versionMismatch({ app, service }: AppInfo): Problem | null {
  return app !== null && service !== null && app !== service ? versionProblem(service) : null;
}

/** The version to name: the app's, or in a browser that of the file service. */
export function shownVersion(info: AppInfo): string | null {
  return info.app ?? info.service;
}

export function serviceLine(info: AppInfo): string {
  if (info.service === null) return 'Not running';
  if (info.app === null) return info.service;
  return versionMismatch(info)?.title ?? `${info.service}, matches the app`;
}

/** What Copy details copies: the two versions and the system, and nothing else. */
export function detailsText(info: AppInfo): string {
  return [
    `FrostSweep ${info.app ?? 'in a browser'}`,
    `File service ${info.service ?? 'not running'}`,
    `System ${info.system ?? 'not named'}`,
  ].join('\n');
}

export function runsKept(count: number, locale?: string): string {
  if (count === 0) return 'No runs are kept.';
  return `${plural(count, 'run is', 'runs are', locale)} kept.`;
}

/** What the page says once the history is cleared. */
export function clearedWords(forgotten: number, kept: number): string {
  const runs = (n: number) => plural(n, 'run', 'runs');
  const done = forgotten === 0 && kept > 0 ? 'The history was not cleared.' : `Cleared the history of ${runs(forgotten)}.`;
  // A record that cannot be read, or that alone knows where a file is that was on its way
  return kept === 0 ? done : `${done} FrostSweep keeps the record of ${runs(kept)}, which it could not finish checking.`;
}
