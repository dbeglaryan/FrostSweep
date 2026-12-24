import type { ReactNode } from 'react';
import { CircleCheck, History as HistoryIcon, Undo2 } from 'lucide-react';
import type { UndoRun } from '../types';
import { baseName } from '../lib/errors';
import type { LastRun } from '../lib/run';
import { countFiles, formatCount, formatWhen } from '../lib/format';

interface Props {
  notice: ReactNode;
  status: ReactNode;
  computer: string;      // "this PC", "this Mac" or "this computer"
  known: boolean;        // the file service has said what can be undone
  run: UndoRun | null;   // the latest run that can be undone
  last: LastRun | null;  // what else the page knows of that run
  locked: boolean;       // a request is running
  onUndo: () => void;    // asks first
  onChooseFolder: () => void;
}

/**
 * History (section 5.13). Until the file service can list every run and search the moved files (E3),
 * it shows the latest run that can be undone, from the same answer as Undo, and has no search.
 */
export default function HistoryView({ notice, status, computer, known, run, last, locked, onUndo, onChooseFolder }: Props) {
  const moved = last?.moved ?? null;
  const back = last?.back ?? 0;
  return (
    <>
      <div className="page-head">
        <h1 tabIndex={-1} className="t-title">History</h1>
        <p className="text-text-2">Every run is kept on {computer}, so you can put files back, even after a restart.</p>
      </div>
      {notice}
      {status}
      {!known ? (
        <p className="text-text-2">The runs show here once FrostSweep can read them.</p>
      ) : run ? (
        <section aria-labelledby="runs-title" className="flex flex-col gap-2">
          <h2 id="runs-title" className="t-section">Runs</h2>
          <ul className="list card">
            <li>
              <HistoryIcon size={16} className="list-icon" />
              <div className="min-w-0">
                <b>{formatWhen(run.started, undefined, { start: true })}</b>
                <div className="meta">{baseName(run.folder)} · {moved === null ? `${countFiles(run.count)} can go back` : `${formatCount(moved)} moved`}</div>
                {back > 0
                  ? <span className="state"><Undo2 size={16} aria-hidden="true" /> Partly put back{moved !== null && `: ${formatCount(back)} of ${formatCount(moved)}`}</span>
                  : <span className="state state-ok"><CircleCheck size={16} aria-hidden="true" /> Can be undone</span>}
              </div>
              <div className="acts">
                <button type="button" onClick={onUndo} disabled={locked} className="btn">
                  <Undo2 size={16} aria-hidden="true" /> {back > 0 ? 'Put back the rest…' : 'Undo all…'}
                </button>
              </div>
            </li>
          </ul>
        </section>
      ) : (
        <div className="card empty">
          <HistoryIcon size={16} className="text-text-2" />
          <h2 className="t-section">Nothing to put back</h2>
          <p className="text-text-2">When you tidy a folder, its run shows here, so you can put its files back.</p>
          <button type="button" onClick={onChooseFolder} disabled={locked} className="btn btn-main">Choose a folder to tidy</button>
        </div>
      )}
    </>
  );
}
