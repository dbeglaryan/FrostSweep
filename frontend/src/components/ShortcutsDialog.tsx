import { useId } from 'react';
import { X } from 'lucide-react';
import { useModal } from '../hooks/useModal';
import { shortcutRows } from '../lib/shell';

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
      ref={dialog} className="dialog small-dlg mid-dlg" aria-labelledby={`${id}-title`}
      // Some Chromium builds never fire "close", so Escape is caught at "cancel" as well
      onCancel={e => { e.preventDefault(); onClose(); }} onClose={onClose}
    >
      <div className="dlg-head">
        <h2 id={`${id}-title`} className="t-title grow min-w-0">Keyboard shortcuts</h2>
        <button type="button" className="btn btn-icon" aria-label="Close" onClick={onClose}><X size={16} aria-hidden="true" /></button>
      </div>
      {/* It scrolls in a low window, and the arrow keys scroll it once it has the focus */}
      <div className="small-dlg-text" tabIndex={0} role="group" aria-labelledby={`${id}-title`}>
        <table className="keys">
          <thead><tr><th scope="col">Keys</th><th scope="col">What it does</th></tr></thead>
          <tbody>
            {shortcutRows(mac, menuBar).map(row => (
              <tr key={row.keys}><th scope="row"><kbd>{row.keys}</kbd></th><td>{row.does}</td></tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="dlg-foot">
        <button ref={first} type="button" className="btn" onClick={onClose}>Close</button>
      </div>
    </dialog>
  );
}
