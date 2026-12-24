import type { MenuItemConstructorOptions } from 'electron';
import type { LinkName } from './links';

// The menu bar. On Windows and Linux it is hidden until Alt or F10; on a Mac it is the system's.

/** What an item asks the page to do. The page does it only while its own button could be pressed. */
export type MenuCommand = 'choose-folder' | 'look-again' | 'shortcuts' | 'about';
export const MENU_COMMANDS: readonly MenuCommand[] = ['choose-folder', 'look-again', 'shortcuts', 'about'];

export function isMenuCommand(value: unknown): value is MenuCommand {
  return (MENU_COMMANDS as readonly unknown[]).includes(value);
}

export interface MenuActions {
  send: (command: MenuCommand) => void;
  openSettingsFolder: () => void;
  openLink: (name: LinkName) => void;
}

/**
 * The items. Those that only the page can do start greyed out, until the page says they can be used.
 * Reload and the developer tools are for development only: without an item, their keys do nothing
 * either, because this menu takes the place of Electron's own.
 */
export function menuTemplate(platform: string, packaged: boolean, actions: MenuActions): MenuItemConstructorOptions[] {
  const mac = platform === 'darwin';
  const command = (id: MenuCommand, label: string, accelerator?: string): MenuItemConstructorOptions => ({
    id, label, accelerator, enabled: false, click: () => actions.send(id),
    // The page has these keys itself. The menu only shows them, so one press never does a thing twice.
    registerAccelerator: false,
  });
  const line: MenuItemConstructorOptions = { type: 'separator' };
  const about = command('about', 'About FrostSweep');
  const settings: MenuItemConstructorOptions = { label: 'Open settings folder', click: actions.openSettingsFolder };

  const macApp: MenuItemConstructorOptions = {
    label: 'FrostSweep',
    submenu: [
      about, line, { role: 'services' }, line, { role: 'hide', label: 'Hide FrostSweep' }, { role: 'hideOthers' }, { role: 'unhide' },
      line, { role: 'quit', label: 'Quit FrostSweep' },
    ],
  };
  const file: MenuItemConstructorOptions = {
    label: '&File',
    submenu: [
      command('choose-folder', 'Choose folder…', 'CommandOrControl+O'),
      command('look-again', 'Look through again', 'F5'),
      line, settings,
      // Windows closes the window on Alt+F4 itself
      ...(mac ? [line, { role: 'close', label: 'Close window' } as const] : [line, { role: 'quit', label: 'E&xit', accelerator: 'Alt+F4', registerAccelerator: false } as const]),
    ],
  };
  // For typing only: Undo here takes back typed text, never a run.
  const edit: MenuItemConstructorOptions = {
    label: '&Edit',
    submenu: [
      { role: 'undo', label: 'Undo' }, { role: 'redo', label: 'Redo' }, line,
      { role: 'cut', label: 'Cut' }, { role: 'copy', label: 'Copy' }, { role: 'paste', label: 'Paste' }, line,
      { role: 'selectAll', label: 'Select all' },
    ],
  };
  const view: MenuItemConstructorOptions = {
    label: '&View',
    submenu: [
      { role: 'zoomIn', label: 'Zoom in' },
      // Ctrl and the plus key without Shift, as on most keyboards the plus needs it
      { role: 'zoomIn', accelerator: 'CommandOrControl+=', visible: false, acceleratorWorksWhenHidden: true },
      { role: 'zoomOut', label: 'Zoom out' }, { role: 'resetZoom', label: 'Actual size' }, line,
      { role: 'togglefullscreen', label: 'Full screen' },
      ...(packaged ? [] : [line, { role: 'reload' } as const, { role: 'toggleDevTools' } as const]),
    ],
  };
  const help: MenuItemConstructorOptions = {
    role: 'help', label: '&Help',
    submenu: [
      command('shortcuts', 'Keyboard shortcuts', 'F1'),
      ...(mac ? [] : [about]), line,
      { label: 'Source code', click: () => actions.openLink('source') },
      { label: 'Report a problem', click: () => actions.openLink('problems') },
    ],
  };
  return [...(mac ? [macApp] : []), file, edit, view, ...(mac ? [{ role: 'windowMenu' } as const] : []), help];
}
