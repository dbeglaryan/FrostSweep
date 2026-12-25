import { useId } from 'react';
import type { LucideIcon } from 'lucide-react';
import { useModal } from '../hooks/useModal';
import DialogClose from './DialogClose';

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

const LOOKS = { main: 'fr-button fr-button-main', delete: 'fr-button fr-button-risk-final' };

/** A small question before something that cannot be taken back. The page behind it cannot be used. */
export default function ConfirmDialog({ title, text, icon: Icon, cancel, actions, onCancel }: Props) {
  const id = useId();
  const { dialog, first } = useModal();

  return (
    <dialog
      ref={dialog} role="alertdialog" className="fr-dialog fr-dialog-small fr-panel fr-panel-clear"
      aria-labelledby={`${id}-title`} aria-describedby={`${id}-text`}
      // Some Chromium builds never fire "close", so Escape is caught at "cancel" as well
      onCancel={e => { e.preventDefault(); onCancel(); }} onClose={onCancel}
    >
      <div className="fr-dialog-head dlg-head">
        <div className={Icon ? 'dlg-outcome' : undefined}>
          {Icon && <Icon className="fr-icon fr-danger" aria-hidden="true" />}
          <h2 id={`${id}-title`} className="wrap-anywhere">{title}</h2>
        </div>
        <DialogClose onClick={onCancel} />
      </div>
      <div className="fr-dialog-body dlg-body"><p id={`${id}-text`} className="fr-quiet wrap-anywhere">{text}</p></div>
      <div className="fr-dialog-foot">
        <button ref={first} type="button" className="fr-button" onClick={onCancel}>{cancel}</button>
        {actions.map(a => (
          <button key={a.label} type="button" className={a.look ? LOOKS[a.look] : 'fr-button'} onClick={a.onClick}>{a.label}</button>
        ))}
      </div>
    </dialog>
  );
}
