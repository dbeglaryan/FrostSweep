import { CircleCheck, History as HistoryIcon, Undo2 } from 'lucide-react';
import type { HistoryRun } from '../../types';
import { formatCount, formatWhen } from '../../lib/format';
import { runLine, runState } from '../../lib/history';
import PagedList from '../duplicates/PagedList';

interface Props {
  runs: HistoryRun[];
  locked: boolean;                       // a request is running
  onUndo: (run: HistoryRun) => void;     // asks first
  onReceipt: (run: HistoryRun) => void;
}

const showing = (shown: number, total: number) => `Showing ${formatCount(shown)} of ${formatCount(total)} runs.`;

/** Every run, newest first: when it was, what it moved, and whether its files can still go back. */
export default function RunList({ runs, locked, onUndo, onReceipt }: Props) {
  return (
    <section aria-labelledby="runs-title" className="flex flex-col gap-2">
      <h2 id="runs-title" className="t-section">Runs</h2>
      <PagedList items={runs} keyOf={run => run.id} className="list card runs" label="Runs, newest first" showing={showing}>
        {run => {
          const when = formatWhen(run.started, undefined, { start: true });
          const state = runState(run);
          const about = `run-${run.id}`;  // two runs can start in the same minute, so their names alone can be the same
          const Icon = state.done ? CircleCheck : Undo2;
          return (
            <>
              <HistoryIcon size={16} aria-hidden="true" className="list-icon" />
              <div className="min-w-0">
                <h3 className="t-section" aria-describedby={about}>{when}</h3>
                <div id={about} className="meta">{runLine(run)}</div>
                <span className={state.done ? 'state state-ok' : 'state'}><Icon size={16} aria-hidden="true" /> {state.words}</span>
              </div>
              <div className="acts">
                {state.button && (
                  <button type="button" className="btn" disabled={locked} aria-label={`${state.button} ${when}`} aria-describedby={about} onClick={() => onUndo(run)}>
                    <Undo2 size={16} aria-hidden="true" /> {state.button}
                  </button>
                )}
                <button type="button" className="btn" disabled={locked} aria-label={`Receipt ${when}`} aria-describedby={about} onClick={() => onReceipt(run)}>Receipt</button>
              </div>
            </>
          );
        }}
      </PagedList>
    </section>
  );
}
