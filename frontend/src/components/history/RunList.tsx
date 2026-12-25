import { CircleCheck, CircleSlash, History as HistoryIcon, Undo2 } from 'lucide-react';
import type { HistoryRun } from '../../types';
import { formatCount, formatWhen } from '../../lib/format';
import { runLine, runState, type RunState } from '../../lib/history';
import PagedList from '../duplicates/PagedList';

interface Props {
  runs: HistoryRun[];
  locked: boolean;                       // a request is running
  onUndo: (run: HistoryRun) => void;     // asks first
  onReceipt: (run: HistoryRun) => void;
}

const STATE_ICONS: Record<RunState['kind'], typeof Undo2> = { undoable: CircleCheck, gone: CircleSlash, back: Undo2, partly: Undo2 };

const showing = (shown: number, total: number) => `Showing ${formatCount(shown)} of ${formatCount(total)} runs.`;

/** Every run, newest first: when it was, what it moved, and whether its files can still go back. */
export default function RunList({ runs, locked, onUndo, onReceipt }: Props) {
  return (
    <section aria-labelledby="runs-title" className="fr-panel">
      <div className="fr-panel-head"><h2 id="runs-title">Runs</h2></div>
      <PagedList items={runs} keyOf={run => run.id} className="fr-list fr-panel-body items runs" label="Runs, newest first" showing={showing}>
        {run => {
          const when = formatWhen(run.started, undefined, { start: true });
          const state = runState(run);
          const about = `run-${run.id}`;  // two runs can start in the same minute, so their names alone can be the same
          const Icon = STATE_ICONS[state.kind];
          return (
            <>
              <HistoryIcon className="fr-icon" aria-hidden="true" />
              <div className="min-w-0">
                <h3 aria-describedby={about}>{when}</h3>
                <div id={about} className="fr-note fr-quiet wrap-anywhere">{runLine(run)}</div>
              </div>
              {/* A state is a word with an icon, never a colour alone */}
              <span className={`state fr-small ${state.kind === 'undoable' ? 'fr-ok' : 'fr-quiet'}`}><Icon className="fr-icon fr-icon-small" aria-hidden="true" /> {state.words}</span>
              <div className="acts">
                {state.button && (
                  <button type="button" className="fr-button fr-button-small" disabled={locked} aria-label={`${state.button} ${when}`} aria-describedby={about} onClick={() => onUndo(run)}>
                    <Undo2 className="fr-icon fr-icon-small" aria-hidden="true" /> {state.button}
                  </button>
                )}
                <button type="button" className="fr-button fr-button-small" disabled={locked} aria-label={`Receipt ${when}`} aria-describedby={about} onClick={() => onReceipt(run)}>Receipt</button>
              </div>
            </>
          );
        }}
      </PagedList>
    </section>
  );
}
