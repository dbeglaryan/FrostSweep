import { RefreshCw } from 'lucide-react';
import { restartProblem, type RestartState } from '../lib/errors';
import Notice from './Notice';

interface Props {
  state: RestartState | null;     // what came of the button, or null before it was pressed
  onRestart: (() => void) | null; // null in a browser, which cannot start the file service
}

/** The file service does not run or answer. Without it no view works, so this shows in every one. */
export default function ServiceNotice({ state, onRestart }: Props) {
  const problem = restartProblem(state);
  return (
    <Notice tone={problem.tone} title={problem.title} text={problem.text}>
      {onRestart && (
        // Not disabled while it starts: a disabled button would lose the focus
        <button id="restart-service" type="button" className="btn btn-main" aria-busy={state === 'busy' || undefined} onClick={onRestart}>
          <RefreshCw size={16} aria-hidden="true" /> {state === 'busy' ? 'Restarting…' : problem.action?.label}
        </button>
      )}
    </Notice>
  );
}
