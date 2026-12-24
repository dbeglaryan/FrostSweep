import { useId, useState } from 'react';
import { Copy, ExternalLink, X } from 'lucide-react';
import { useModal } from '../hooks/useModal';
import { detailsText, serviceLine, shownVersion, versionMismatch, type AppInfo } from '../lib/about';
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
      ref={dialog} className="dialog small-dlg mid-dlg about-dlg" aria-labelledby={`${id}-title`} aria-describedby={`${id}-text`}
      // Some Chromium builds never fire "close", so Escape is caught at "cancel" as well
      onCancel={e => { e.preventDefault(); onClose(); }} onClose={onClose}
    >
      <div className="dlg-head">
        <FrostSweepMark size={40} />
        <div className="grow min-w-0">
          <h2 id={`${id}-title`} className="t-title">FrostSweep</h2>
          {version !== null && <p className="text-text-2">Version {version}</p>}
        </div>
        <button type="button" className="btn btn-icon" aria-label="Close" onClick={onClose}><X size={16} aria-hidden="true" /></button>
      </div>
      <div className="small-dlg-text">
        <p id={`${id}-text`}>Sorts a folder into folders, shows the plan first, and can undo it.</p>
        <dl className="about-facts">
          <dt>App</dt><dd>{info.app ?? 'Open in a browser'}</dd>
          <dt>File service</dt><dd>{serviceLine(info)}{mismatch && ` ${mismatch.text}`}</dd>
          <dt>Privacy</dt><dd>Works offline. Your files and their names never leave {computer}.</dd>
        </dl>
        <p role="status" className="meta"><span key={said.n}>{said.words}</span></p>
      </div>
      <div className="dlg-foot">
        <button type="button" className="btn" onClick={copy}><Copy size={16} aria-hidden="true" /> Copy details</button>
        {onSource && (
          <button type="button" className="btn" onClick={openSource}><ExternalLink size={16} aria-hidden="true" /> Source code</button>
        )}
        <button ref={first} type="button" className="btn dlg-end" onClick={onClose}>Close</button>
      </div>
    </dialog>
  );
}
