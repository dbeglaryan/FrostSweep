import { X } from 'lucide-react';

/** The cross at the top right of a dialog, with its word under the pointer and on focus. */
export default function DialogClose({ onClick }: { onClick: () => void }) {
  return (
    <button type="button" className="fr-button fr-button-quiet fr-button-icon dlg-close" aria-label="Close" onClick={onClick}>
      <X className="fr-icon" aria-hidden="true" />
      <span className="fr-tip" aria-hidden="true">Close</span>
    </button>
  );
}
