// The shell of the window: the views, the bottom strip, the window title and the keys that work in
// every view. It has no React and no DOM, and its
// runtime imports name the .ts file, so the unit tests can load it in Node.
import type { UndoRun } from '../types';
import { baseName } from './errors.ts';
import { countFiles, formatCount, formatWhen } from './format.ts';

export type View = 'tidy' | 'history' | 'duplicates' | 'rules' | 'settings';

/** The views in the order of the nav pane, each with the key that opens it with Ctrl (Cmd on a Mac). */
export const VIEWS: readonly { id: View; label: string; key: string }[] = [
  { id: 'tidy', label: 'Tidy', key: '1' },
  { id: 'history', label: 'History', key: '2' },
  { id: 'duplicates', label: 'Duplicates', key: '3' },
  { id: 'rules', label: 'Rules', key: '4' },
  { id: 'settings', label: 'Settings', key: ',' },
];

/** The id of "Where did it go?" in the top bar, which Ctrl+F puts the focus in. */
export const NAV_FIELD = 'nav-find';

export function viewLabel(view: View): string {
  return VIEWS.find(v => v.id === view)?.label ?? 'Tidy';
}

/** The words for the computer the app runs on. */
export function thisComputer(platform: string): string {
  if (platform === 'win32') return 'this PC';
  if (platform === 'darwin') return 'this Mac';
  return 'this computer';
}

/** A shortcut as aria-keyshortcuts writes it: Ctrl is Cmd on a Mac. */
export function keyShortcut(key: string, mac: boolean): string {
  return `${mac ? 'Meta' : 'Control'}+${key}`;
}

/** A shortcut as the page shows it beside a command, such as "Ctrl+O". */
export function keyLabel(key: string, mac: boolean): string {
  return `${mac ? 'Cmd' : 'Ctrl'}+${key}`;
}

/** What the file service is doing for the page. Only some of it shows in the window title. */
export type Busy =
  | { doing: 'look' | 'plan' | 'copies'; folder: string }
  // file: the one it has come to, once the file service has said so. total can be fewer than count.
  | { doing: 'move' | 'undo'; count: number | null; file?: number; total?: number }
  | { doing: 'done' | 'stopped'; count: number | null }  // the receipt is open
  | { doing: 'save-rules' | 'load-rules' | 'clear-history' };

/**
 * The window title, which is also the name of the taskbar button. Moving, putting
 * back and looking through come first, so the taskbar says what FrostSweep is doing even while
 * another view is open.
 */
export function windowTitle(view: View, folder: string, busy: Busy | null): string {
  const titled = (words: string) => `${words} – FrostSweep`;
  // Making a plan reads the folder again, so it looks the same as looking through.
  if (busy?.doing === 'look' || busy?.doing === 'plan') return titled(`Looking through ${baseName(busy.folder)}`);
  if (busy?.doing === 'move' || busy?.doing === 'undo') {
    const doing = busy.doing === 'move' ? 'Moving' : 'Putting back';
    // Before the first file, the title has the total only.
    if (busy.file && busy.total) return titled(`${doing} ${formatCount(busy.file)} of ${formatCount(busy.total)}`);
    return titled(`${doing} ${busy.count === null ? 'files' : countFiles(busy.count)}`);
  }
  if ((busy?.doing === 'done' || busy?.doing === 'stopped') && busy.count !== null) {
    return titled(`${busy.doing === 'done' ? 'Done' : 'Stopped'}: ${formatCount(busy.count)} moved`);
  }
  if (view !== 'tidy') return titled(viewLabel(view));
  const chosen = folder.trim();
  return chosen ? titled(baseName(chosen)) : 'FrostSweep';
}

export interface Strip {
  kind: 'promise' | 'last-run' | 'service';
  long: string;   // in a window wider than 47.5rem
  short: string;  // in a narrower one
  button: string | null;  // what puts files of the last run back, or null when it offers none
}

/**
 * The bottom strip. Tidy and History show the promise even after a run, because
 * Tidy has its own way to undo and History lists the run, so neither repeats "Undo all…". `moved` is
 * how many files the run moved, or null when only the files that can still go back are known.
 */
export function stripFor(
  view: View, serviceDown: boolean, lastRun: UndoRun | null, moved: number | null, now: Date = new Date(),
): Strip {
  if (serviceDown) {
    return {
      kind: 'service', button: null,
      long: 'The file service is not running. Nothing can move until it restarts.',
      short: 'The file service is not running.',
    };
  }
  if (lastRun && (view === 'duplicates' || view === 'rules' || view === 'settings')) {
    const when = formatWhen(lastRun.started, now);
    return {
      kind: 'last-run', button: lastRun.back ? 'Put back the rest…' : 'Undo all…',
      long: `Last run ${when}: ${moved === null ? `${countFiles(lastRun.count)} from ${baseName(lastRun.folder)} can go back`
        : `moved ${countFiles(moved)} from ${baseName(lastRun.folder)}`}. Every run can be undone.`,
      short: `Last run ${when}: ${moved === null ? `${formatCount(lastRun.count)} can go back` : `${formatCount(moved)} moved`}.`,
    };
  }
  return {
    kind: 'promise', button: null,
    long: 'Nothing moves until you approve a plan. Every run can be undone, even after a restart.',
    short: 'Nothing moves until you approve. Every run can be undone.',
  };
}

/**
 * What the page last said, with the view whose action it is about, or null when no view's is. quiet:
 * another region on screen reads the same result, as the Tidy summary does at the end of a look.
 */
export interface Said {
  id: number;
  message: string;
  view: View | null;
  quiet?: boolean;
}

export interface StatusState {
  view: View;
  last: Said | undefined;                              // the latest thing said
  noticeLine: { id: number; danger: boolean } | null;  // the one with the words of the latest notice
  connecting: boolean;                                  // the rules have not loaded, and no notice says why
}

/**
 * The status line. `spoken` is the text of the one polite status region, which
 * reads every result, also one that arrives while the person is in another view. `visible` is the
 * same words on screen, in the view whose action wrote them only. The words of a notice are not
 * shown twice, not even once the notice is gone, and those of an error are left to the alert. A
 * quiet line is left to the region that reads it, so one result is never read out twice.
 */
export function statusFor({ view, last, noticeLine, connecting }: StatusState): { visible: string; spoken: string } {
  if (connecting) {
    const words = 'Connecting to the file service.';
    // In the views whose buttons need it. History has its own sentence for the wait.
    const visible = view === 'rules' ? `${words} The rules appear when it answers.`
      : view === 'tidy' || view === 'duplicates' ? words : '';
    return { visible, spoken: words };
  }
  if (!last) return { visible: '', spoken: '' };
  const repeats = noticeLine?.id === last.id;
  return {
    visible: !repeats && (last.view ?? 'tidy') === view ? last.message : '',
    spoken: (repeats && noticeLine?.danger) || last.quiet ? '' : last.message,
  };
}

/** What a key does in every view. The page decides when each one has something to do. */
export type Shortcut = View | 'choose-folder' | 'look-again' | 'find' | 'review' | 'save' | 'next-region' | 'previous-region' | 'shortcuts';

export type KeyPress = Pick<KeyboardEvent, 'key' | 'code' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey'>;

/**
 * The shortcut a key press asks for, or null. Ctrl is Cmd on a Mac. Digits are read
 * from the key's place, so Ctrl+1 works on keyboards that need Shift for digits; letters from the
 * key's label, so Ctrl+O works on any Latin layout.
 */
export function shortcutOf(press: KeyPress, mac: boolean): Shortcut | null {
  if (press.altKey) return null;  // AltGr is Ctrl+Alt, and Alt belongs to the menu bar
  const command = mac ? press.metaKey && !press.ctrlKey : press.ctrlKey && !press.metaKey;
  if (!command) {
    if (press.ctrlKey || press.metaKey) return null;
    if (press.key === 'F1' && !press.shiftKey) return 'shortcuts';
    if (press.key === 'F5' && !press.shiftKey) return 'look-again';
    if (press.key === 'F6') return press.shiftKey ? 'previous-region' : 'next-region';
    return null;
  }
  if (press.shiftKey) return null;
  const digit = /^Digit([1-4])$/.exec(press.code)?.[1] ?? (/^[1-4]$/.test(press.key) ? press.key : null);
  if (digit) return VIEWS[Number(digit) - 1].id;
  if (press.key === ',' || press.code === 'Comma') return 'settings';
  if (press.key === 'Enter') return 'review';
  const letter = /^[a-z]$/i.test(press.key) ? press.key.toLowerCase() : /^Key([A-Z])$/.exec(press.code)?.[1].toLowerCase();
  if (letter === 'o') return 'choose-folder';
  if (letter === 'f') return 'find';
  if (letter === 's') return 'save';
  return null;
}

/** What the page is doing, as far as the keys need to know. */
export interface KeyState {
  view: View;
  locked: boolean;     // the file service is doing something for the page
  ready: boolean;      // the rules have loaded
  folder: string;      // the folder chosen on Tidy
  canReview: boolean;  // the filters make sense, so Review the plan can be pressed
}

/**
 * What a key may start. Moving and putting back files are not here: they always need a button,
 * and the most a key does is open the plan, which still needs Move.
 */
export interface KeyActions {
  chooseView: (view: View) => void;
  chooseFolder: () => void;
  lookAgain: () => void;
  find: () => void;  // to the field "Where did it go?"
  review: () => void;
  save: () => void;
  focusRegion: (back: boolean) => void;
  showShortcuts: () => void;
}

/**
 * What each key does now. One that is left out has nothing to do, so it keeps its usual meaning.
 * Each works only where its button does, and only while that button can be pressed.
 */
export function shortcutActions(state: KeyState, actions: KeyActions): Partial<Record<Shortcut, () => void>> {
  const onTidy = state.view === 'tidy' && !state.locked && state.ready;
  return {
    ...Object.fromEntries(VIEWS.map(v => [v.id, () => actions.chooseView(v.id)])),
    'choose-folder': state.locked ? undefined : actions.chooseFolder,
    'look-again': onTidy && state.folder.trim() ? actions.lookAgain : undefined,
    find: state.locked ? undefined : actions.find,
    review: onTidy && state.canReview ? actions.review : undefined,
    save: state.view === 'rules' && !state.locked && state.ready ? actions.save : undefined,
    'next-region': () => actions.focusRegion(false),
    'previous-region': () => actions.focusRegion(true),
    shortcuts: actions.showShortcuts,
  };
}

/** What the items of the menu bar do: those a key does too, and About. */
export type MenuActions = Partial<Record<string, () => void>>;

/** The items the page can do now, from what the keys do now. None while a dialog is open, which has its own keys. */
export function menuActions(keys: Partial<Record<Shortcut, () => void>>, about: () => void, covered: boolean): MenuActions {
  if (covered) return {};
  return Object.fromEntries(Object.entries({
    'choose-folder': keys['choose-folder'], 'look-again': keys['look-again'], shortcuts: keys.shortcuts, about,
  }).filter(([, run]) => run !== undefined));
}

/** Every key and what it does, for the Keyboard shortcuts dialog. menuBar: the window has one of its own. */
export function shortcutRows(mac: boolean, menuBar: boolean): { keys: string; does: string }[] {
  const key = (k: string) => keyLabel(k, mac);
  return [
    { keys: key('O'), does: 'Choose a folder' },
    { keys: 'F5', does: 'Look through the folder again' },
    { keys: key('Enter'), does: 'Review the plan. It never moves files' },
    { keys: key('F'), does: 'Where did it go? In the plan: find a file in this plan' },
    { keys: `${key('1')} to ${key('4')}`, does: VIEWS.slice(0, 4).map(v => v.label).join(', ') },
    { keys: key(','), does: 'Settings' },
    { keys: key('S'), does: 'Save rules, or save the receipt' },
    { keys: 'Esc', does: 'Close a dialog or menu. While files move, it points to Stop' },
    { keys: 'F1', does: 'Keyboard shortcuts' },
    { keys: 'F6', does: 'Move between the nav pane, the page and the bottom strip' },
    ...(menuBar && !mac ? [{ keys: 'Alt or F10', does: 'Show the menu bar' }] : []),
    { keys: key('Z'), does: 'Undo typing only. Undoing a run always needs a button' },
  ];
}

/**
 * F6 moves between the regions: nav pane, page and bottom strip, then round again. Shift+F6 goes the
 * other way. From outside every region, F6 starts at the first and Shift+F6 at the last.
 */
export function nextRegion(current: number, count: number, back: boolean): number {
  if (current < 0 || current >= count) return back ? count - 1 : 0;
  return (current + (back ? count - 1 : 1)) % count;
}
