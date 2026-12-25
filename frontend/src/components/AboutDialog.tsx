import { useId, useState } from 'react';
import { Copy, ExternalLink } from 'lucide-react';
import { useModal } from '../hooks/useModal';
import { detailsText, serviceLine, shownVersion, versionMismatch, type AppInfo } from '../lib/about';
import DialogClose from './DialogClose';
import FrostSweepMark from './FrostSweepMark';

interface Props {
  info: AppInfo;
  computer: string;  // "this PC", "this Mac" or "this computer"
  onSource: (() => Promise<boolean>) | null;  // opens the project page, or null in a browser
  onClose: () => void;
}

/** The two versions, that everything stays on this computer, and the details for a problem report. */
export default function AboutDialog({ info, computer, onSource, onClose }: Props) {
  const id = useId();
  const { dialog, first } = useModal();
  // The key is new each time, so the same words twice are read out twice.
  const [said, setSaid] = useState({ n: 0, words: '' });
  const say = (words: string) => setSaid(prev => ({ n: prev.n + 1, words }));
  const version = shownVersion(info);
  const mismatch = versionMismatch(info);

  const copy = () => {
    navigator.clipboard.writeText(detailsText(info)).then(
      () => say('The details are copied.'), () => say('The details could not be copied. Try again.'));
  };
  const openSource = () => {
    onSource?.().catch(() => false).then(opened => {
      say(opened ? 'The project page is open in your browser.' : 'FrostSweep could not open your browser.');
    });
  };

  return (
    <dialog
      ref={dialog} className="fr-dialog fr-dialog-small fr-panel fr-panel-clear" aria-labelledby={`${id}-title`} aria-describedby={`${id}-text`}
      // Some Chromium builds never fire "close", so Escape is caught at "cancel" as well
      onCancel={e => { e.preventDefault(); onClose(); }} onClose={onClose}
    >
      <div className="fr-dialog-head dlg-head">
        <div className="fr-line gap-4">
          <FrostSweepMark large />
          <div>
            <h2 id={`${id}-title`}>FrostSweep</h2>
            {version !== null && <p>Version {version}</p>}
          </div>
        </div>
        <DialogClose onClick={onClose} />
      </div>
      <div className="fr-dialog-body dlg-body">
        <p id={`${id}-text`}>Sorts a folder into folders, shows the plan first, and can undo it.</p>
        <dl className="fr-facts">
          <dt>App</dt><dd>{info.app ?? 'Open in a browser'}</dd>
          <dt>File service</dt><dd>{serviceLine(info)}{mismatch && ` ${mismatch.text}`}</dd>
          <dt>Privacy</dt><dd>Works offline. Your files and their names never leave {computer}.</dd>
        </dl>
        <p role="status" className="said fr-small fr-quiet"><span key={said.n}>{said.words}</span></p>
      </div>
      <div className="fr-dialog-foot">
        <button type="button" className="fr-button" onClick={copy}><Copy className="fr-icon" aria-hidden="true" /> Copy details</button>
        {onSource && (
          <button type="button" className="fr-button" onClick={openSource}><ExternalLink className="fr-icon" aria-hidden="true" /> Source code</button>
        )}
        <button ref={first} type="button" className="fr-button dlg-end" onClick={onClose}>Close</button>
      </div>
    </dialog>
  );
}
