import { CircleCheck, Save, Undo2 } from 'lucide-react';
import type { UndoRun } from '../../types';
import { formatWhen } from '../../lib/format';
import { lastRunLine, type LastRun } from '../../lib/run';

interface Props {
  run: UndoRun;
  last: LastRun;             // what the page knows of the run beyond what can go back
  locked: boolean;
  onUndo: () => void;        // asks first
  onSeeMoved: () => void;    // opens the receipt
  onSaveReceipt: () => void;
}

/**
 * The last-run card, at the top of Tidy while the latest run can be undone, also after a restart.
 * After a restart the page has no list of the files, so then the receipt can be saved, not opened.
 */
export default function LastRunCard({ run, last, locked, onUndo, onSeeMoved, onSaveReceipt }: Props) {
  return (
    <section aria-labelledby="last-run" className="card lastrun">
      <CircleCheck size={16} aria-hidden="true" className="lastrun-icon" />
      {/* After a run the focus comes here, so the person hears what happened */}
      <h2 id="last-run" tabIndex={-1} className="t-section max-w-fit">Last run: {formatWhen(run.started)}</h2>
      <p className="wrap-anywhere">{lastRunLine(run, last)}</p>
      <div className="acts">
        <button type="button" className="btn" disabled={locked} onClick={onUndo}>
          <Undo2 size={16} aria-hidden="true" /> {last.back > 0 ? 'Put back the rest…' : 'Undo all…'}
        </button>
        {last.receipt ? (
          <button type="button" className="btn" disabled={locked} onClick={onSeeMoved}>See what moved</button>
        ) : (
          <button type="button" className="btn" disabled={locked} onClick={onSaveReceipt}>
            <Save size={16} aria-hidden="true" /> Save receipt…
          </button>
        )}
      </div>
    </section>
  );
}
