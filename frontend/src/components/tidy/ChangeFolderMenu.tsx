import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { ChevronDown, Cloud, Folder, FolderOpen, X } from 'lucide-react';
import type { FolderChoice } from '../../lib/folders';

interface Props {
  recent: FolderChoice[];             // up to five, the newest first
  onChooseAnother: () => void;        // the system's folder picker
  onChoose: (path: string) => void;   // look through a recent folder
  onClear: () => void;
  disabled: boolean;
  shortcut: string;                   // "Ctrl+O", or "Cmd+O" on a Mac
  keys: string;                       // the same for aria-keyshortcuts
}

/**
 * "Change folder" and its menu. Up and Down move, Home and End go to the
 * ends, Enter chooses, and Esc closes the menu and gives the focus back to "Change folder".
 */
export default function ChangeFolderMenu({ recent, onChooseAnother, onChoose, onClear, disabled, shortcut, keys }: Props) {
  const id = useId();
  const [open, setOpen] = useState(false);
  // Which item takes the focus when the menu opens: the first, or the last after Up.
  const [start, setStart] = useState<'first' | 'last'>('first');
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);

  const items = () => [...(menu.current?.querySelectorAll<HTMLElement>('[role=menuitem]') ?? [])];

  useEffect(() => {
    if (!open) return;
    const all = items();
    (start === 'last' ? all.at(-1) : all[0])?.focus();
    // A press anywhere else closes the menu and leaves the focus where it went.
    const away = (e: PointerEvent) => {
      if (!menu.current?.contains(e.target as Node) && !button.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', away);
    return () => document.removeEventListener('pointerdown', away);
  }, [open, start]);

  const close = (focusButton: boolean) => {
    setOpen(false);
    if (focusButton) button.current?.focus();
  };
  // Each item closes the menu first, so the focus is back on "Change folder" before what it does.
  const choose = (run: () => void) => () => { close(true); run(); };

  const onMenuKey = (e: KeyboardEvent) => {
    const all = items();
    const at = all.indexOf(document.activeElement as HTMLElement);
    const go = (i: number) => { e.preventDefault(); all[(i + all.length) % all.length]?.focus(); };
    if (e.key === 'ArrowDown') go(at + 1);
    else if (e.key === 'ArrowUp') go(at - 1);
    else if (e.key === 'Home') go(0);
    else if (e.key === 'End') go(all.length - 1);
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(true); }
    else if (e.key === 'Tab') close(false);
  };

  const onButtonKey = (e: KeyboardEvent) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    setStart(e.key === 'ArrowUp' ? 'last' : 'first');
    setOpen(true);
  };

  return (
    <div className="menu-anchor">
      <button
        ref={button} type="button" disabled={disabled} className="fr-button"
        data-state={open ? 'open' : undefined} aria-haspopup="menu" aria-expanded={open} aria-controls={open ? `${id}-menu` : undefined}
        onClick={() => { setStart('first'); setOpen(!open); }} onKeyDown={onButtonKey}
      >
        Change folder <ChevronDown className="fr-icon fr-icon-small chevron" aria-hidden="true" />
      </button>
      {open && (
        <div ref={menu} id={`${id}-menu`} role="menu" aria-label="Change folder" className="fr-menu" onKeyDown={onMenuKey}>
          <button type="button" role="menuitem" tabIndex={-1} aria-keyshortcuts={keys} className="fr-menu-item" onClick={choose(onChooseAnother)}>
            <FolderOpen className="fr-icon fr-icon-small" aria-hidden="true" />
            <span className="fr-grow">Choose another folder…</span>
            <kbd className="fr-key">{shortcut}</kbd>
          </button>
          {recent.length > 0 && (
            <>
              <div role="separator" className="fr-menu-line" />
              <div role="group" aria-labelledby={`${id}-recent`}>
                <div id={`${id}-recent`} role="presentation" className="fr-small fr-faint px-2.5 pt-1.5 pb-0.5">Recent folders</div>
                {recent.map(f => (
                  <button key={f.path} type="button" role="menuitem" tabIndex={-1} className="fr-menu-item" onClick={choose(() => onChoose(f.path))}>
                    {f.line === f.path ? <Folder className="fr-icon fr-icon-small" aria-hidden="true" /> : <Cloud className="fr-icon fr-icon-small" aria-hidden="true" />}
                    <span className="fr-grow">
                      <span className="block">{f.name}</span>
                      <span className={`block wrap-anywhere fr-quiet ${f.line === f.path ? 'fr-path' : 'fr-small'}`}>{f.line}</span>
                    </span>
                  </button>
                ))}
              </div>
              <div role="separator" className="fr-menu-line" />
              <button type="button" role="menuitem" tabIndex={-1} className="fr-menu-item" onClick={choose(onClear)}>
                <X className="fr-icon fr-icon-small" aria-hidden="true" />
                <span className="fr-grow">Clear recent folders</span>
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
}
