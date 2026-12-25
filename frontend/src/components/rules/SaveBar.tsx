import { keyShortcut } from '../../lib/shell';

interface Props {
  mac: boolean;
  onDiscard: () => void;
  onSave: () => void;
}

/** Stays at the bottom of the page while there are changes that are not saved. */
export default function SaveBar({ mac, onDiscard, onSave }: Props) {
  return (
    <div className="savebar" role="region" aria-label="Unsaved changes">
      <p className="fr-grow fr-medium">You have unsaved changes.</p>
      <button type="button" className="fr-button" onClick={onDiscard}>Discard</button>
      <button type="button" className="fr-button fr-button-main" aria-keyshortcuts={keyShortcut('S', mac)} onClick={onSave}>Save rules</button>
    </div>
  );
}
