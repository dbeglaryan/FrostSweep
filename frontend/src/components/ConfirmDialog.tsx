import { useEffect, useId, useRef } from 'react';
import { X, type LucideIcon } from 'lucide-react';

export interface ConfirmAction {
  label: string;
  look?: 'main' | 'delete';  // the one main button, or the final red one
  onClick: () => void;
}

interface Props {
  title: string;
  text: string;
  icon?: LucideIcon;     // in the colour of a delete
  cancel: string;        // the safe button, which gets the focus
  actions: ConfirmAction[];
  onCancel: () => void;
}

const LOOKS = { main: 'btn btn-main', delete: 'btn btn-del-final' };

/** A small question before something that cannot be taken back. The page behind it cannot be used. */
export default function ConfirmDialog({ title, text, icon: Icon, cancel, actions, onCancel }: Props) {
  const id = useId();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const opener = useRef<Element | null>(null);

  // autoFocus does not work inside a dialog, so the safe button gets the focus here. React runs
  // effects twice in development, and showModal throws on an open dialog.
  useEffect(() => {
    opener.current ??= document.activeElement;
    if (dialogRef.current && !dialogRef.current.open) dialogRef.current.showModal();
    cancelRef.current?.focus();
    // The dialog is taken off the page rather than closed, so the browser gives no focus back.
    return () => { if (opener.current instanceof HTMLElement) opener.current.focus(); };
  }, []);

  return (
    <dialog
      ref={dialogRef} role="alertdialog" className="dialog small-dlg"
      aria-labelledby={`${id}-title`} aria-describedby={`${id}-text`}
      // Some Chromium builds never fire "close", so Escape is caught at "cancel" as well
      onCancel={e => { e.preventDefault(); onCancel(); }} onClose={onCancel}
    >
      <div className="dlg-head">
        {Icon && <Icon size={16} className="dlg-icon" aria-hidden="true" />}
        <h2 id={`${id}-title`} className="t-title grow min-w-0 wrap-anywhere">{title}</h2>
        <button type="button" className="btn btn-icon" aria-label="Close" onClick={onCancel}>
          <X size={16} aria-hidden="true" />
        </button>
      </div>
      <p id={`${id}-text`} className="small-dlg-text">{text}</p>
      <div className="dlg-foot">
        <button ref={cancelRef} type="button" className="btn" onClick={onCancel}>{cancel}</button>
        {actions.map(a => (
          <button key={a.label} type="button" className={a.look ? LOOKS[a.look] : 'btn'} onClick={a.onClick}>{a.label}</button>
        ))}
      </div>
    </dialog>
  );
}
