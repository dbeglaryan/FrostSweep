import { History as HistoryIcon, OctagonAlert, ShieldCheck } from 'lucide-react';
import type { Strip } from '../lib/shell';

const ICONS = { promise: ShieldCheck, 'last-run': HistoryIcon, service: OctagonAlert };

interface Props {
  strip: Strip;
  locked: boolean;     // a request is running
  onUndo: () => void;  // its button, which asks first
}

/**
 * The strip under the page in every view: what is always true, or what is wrong. Both texts are on the
 * page and the width of the window shows one, so a zoomed window gets the short one too.
 */
export default function PromiseStrip({ strip, locked, onUndo }: Props) {
  const Icon = ICONS[strip.kind];
  return (
    // tabIndex: F6 can move the focus here when the strip has no button
    <footer id="app-strip" tabIndex={-1} className="strip">
      <Icon className={`fr-icon fr-icon-small${strip.kind === 'service' ? ' fr-danger' : ''}`} aria-hidden="true" />
      <span className="strip-long">{strip.long}</span>
      <span className="strip-short">{strip.short}</span>
      {strip.button && <button type="button" disabled={locked} onClick={onUndo} className="fr-button fr-button-small">{strip.button}</button>}
    </footer>
  );
}
