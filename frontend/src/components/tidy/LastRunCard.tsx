import { CircleCheck, Undo2 } from 'lucide-react';
import type { UndoRun } from '../../types';
import { baseName } from '../../lib/errors';
import { countFiles, formatWhen } from '../../lib/format';

interface Props {
  run: UndoRun;
  locked: boolean;
  onUndo: () => void;
}

/**
 * The last-run card (section 5.11), at the top of Tidy while the latest run can be undone, also
 * after a restart. Until the Undo dialog and the receipt come (step 7), its button puts the files
 * back at once, as Undo did before. Putting files back is safe.
 */
export default function LastRunCard({ run, locked, onUndo }: Props) {
  return (
    <section aria-labelledby="last-run" className="card lastrun">
      <CircleCheck size={16} aria-hidden="true" className="lastrun-icon" />
      {/* After a run the focus comes here, so the person hears what happened */}
      <h2 id="last-run" tabIndex={-1} className="t-section max-w-fit">Last run: {formatWhen(run.started)}</h2>
      <p className="wrap-anywhere">Moved {countFiles(run.count)} out of {baseName(run.folder)}.</p>
      <div className="acts">
        <button type="button" className="btn" disabled={locked} onClick={onUndo}>
          <Undo2 size={16} aria-hidden="true" /> Undo {countFiles(run.count)}
        </button>
      </div>
    </section>
  );
}
