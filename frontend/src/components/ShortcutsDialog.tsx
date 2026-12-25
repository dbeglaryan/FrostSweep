import { useId } from 'react';
import { useModal } from '../hooks/useModal';
import { shortcutRows } from '../lib/shell';
import DialogClose from './DialogClose';

interface Props {
  mac: boolean;      // Cmd instead of Ctrl
  menuBar: boolean;  // the window has a menu bar of its own, as the desktop app does
  onClose: () => void;
}

/** Every key and what it does. */
export default function ShortcutsDialog({ mac, menuBar, onClose }: Props) {
  const id = useId();
  const { dialog, first } = useModal();
  return (
    <dialog
      ref={dialog} className="fr-dialog fr-dialog-small fr-panel fr-panel-clear" aria-labelledby={`${id}-title`}
      // Some Chromium builds never fire "close", so Escape is caught at "cancel" as well
      onCancel={e => { e.preventDefault(); onClose(); }} onClose={onClose}
    >
      <div className="fr-dialog-head dlg-head">
        <h2 id={`${id}-title`}>Keyboard shortcuts</h2>
        <DialogClose onClick={onClose} />
      </div>
      {/* It scrolls in a low window, and the arrow keys scroll it once it has the focus */}
      <div className="fr-dialog-body dlg-body" tabIndex={0} role="group" aria-labelledby={`${id}-title`}>
        <table className="fr-table keys">
          <thead><tr><th scope="col">Keys</th><th scope="col">What it does</th></tr></thead>
          <tbody>
            {shortcutRows(mac, menuBar).map(row => (
              <tr key={row.keys}><th scope="row"><kbd className="fr-key">{row.keys}</kbd></th><td>{row.does}</td></tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="fr-dialog-foot">
        <button ref={first} type="button" className="fr-button" onClick={onClose}>Close</button>
      </div>
    </dialog>
  );
}
