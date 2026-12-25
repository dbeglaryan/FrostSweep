import { CircleCheck, Info, Undo2 } from 'lucide-react';
import type { UndoRun } from '../../types';
import { formatWhen } from '../../lib/format';
import { lastRunLine, wasStopped, type LastRun } from '../../lib/run';

interface Props {
  run: UndoRun;
  last: LastRun;             // what the page knows of the run beyond what can go back
  locked: boolean;
  onUndo: () => void;        // asks first
  onSeeMoved: () => void;    // opens the receipt, from the record of the run after a restart
}

/**
 * The last-run card, at the top of Tidy while the latest run can be undone, also after a restart.
 */
export default function LastRunCard({ run, last, locked, onUndo, onSeeMoved }: Props) {
  // As in the receipt: the tick is for a run that came to its end
  const stopped = wasStopped(run, last);
  const Icon = stopped ? Info : CircleCheck;
  return (
    <section aria-labelledby="last-run" className="fr-panel">
      <div className="fr-panel-head py-3">
        <Icon className={stopped ? 'fr-icon fr-quiet' : 'fr-icon fr-ok'} aria-hidden="true" />
        <div className="fr-grow">
          {/* After a run the focus comes here, so the person hears what happened */}
          <h2 id="last-run" tabIndex={-1} className="max-w-fit">Last run: {formatWhen(run.started)}</h2>
          <p className="fr-note fr-quiet wrap-anywhere mt-1">{lastRunLine(run, last)}</p>
        </div>
        <div className="fr-line fr-wrap gap-2">
          <button type="button" className="fr-button" disabled={locked} onClick={onUndo}>
            <Undo2 className="fr-icon fr-icon-small" aria-hidden="true" /> {last.back > 0 ? 'Put back the rest…' : 'Undo all…'}
          </button>
          <button id="see-moved" type="button" className="fr-button" disabled={locked} onClick={onSeeMoved}>See what moved</button>
        </div>
      </div>
    </section>
  );
}
