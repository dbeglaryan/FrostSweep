import { useEffect, useRef, type ReactNode } from 'react';
import { History as HistoryIcon, Search, X } from 'lucide-react';
import MovedFileList from '../components/history/MovedFileList';
import RunList from '../components/history/RunList';
import Notice from '../components/Notice';
import type { PathActions } from '../components/PathButton';
import type { History } from '../hooks/useHistory';
import { HISTORY_FIELD, KEPT_RUNS, unreadableNotice } from '../lib/history';
import { keyShortcut } from '../lib/shell';
import type { HistoryFile, HistoryRun } from '../types';

interface Props extends Omit<PathActions, 'onOpenFolder'> {
  notice: ReactNode;
  status: ReactNode;
  computer: string;      // "this PC", "this Mac" or "this computer"
  mac: boolean;
  history: Omit<History, 'refresh'>;
  query: string;
  locked: boolean;       // a request is running, or the file service does not answer
  serviceDown: boolean;  // it does not answer, so what is typed is looked for later
  notes: ReadonlyMap<string, string>;  // why a file did not go back
  focusField: number;    // goes up when the field is to take the focus, as with Ctrl+F, or 0
  onQuery: (query: string) => void;
  onUndo: (run: HistoryRun) => void;   // asks first
  onReceipt: (run: HistoryRun) => void;
  onPutBack: (file: HistoryFile, row: HTMLElement | null) => void;
  onTryAgain: () => void;
  onChooseFolder: () => void;
}

/** History: where a moved file is now, by any part of its name, and every run, newest first. */
export default function HistoryView(p: Props) {
  const { history, query } = p;
  const heading = useRef<HTMLHeadingElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const { focusField } = p;
  // The field is there once the runs are, if there are any
  const ready = history.runs !== null;
  const hasField = ready && history.runs?.length !== 0;
  useEffect(() => {
    if (focusField === 0 || !ready) return;
    (field.current ?? heading.current)?.focus();
    field.current?.select();
  }, [focusField, ready, hasField]);
  // Try again goes with its notice, and takes the focus with it
  const hadProblem = useRef(false);
  const failed = history.problem !== null;
  useEffect(() => {
    if (hadProblem.current && !failed && document.activeElement === document.body) heading.current?.focus();
    hadProblem.current = failed;
  }, [failed]);
  // No answer comes for new words while the file service is down, so what was found for others goes
  const wanted = query.trim();
  const waiting = p.serviceDown && wanted !== '' && history.found?.query !== wanted;
  const unreadable = unreadableNotice(history.unreadable, p.computer);
  return (
    <>
      <div className="fr-head">
        <div>
          <h1 ref={heading} tabIndex={-1} className="max-w-fit">History</h1>
          <p>The last {KEPT_RUNS} runs are kept on {p.computer}, so you can find a moved file or put files back.</p>
        </div>
      </div>
      {p.notice}
      {p.status}
      {history.problem && (
        <Notice tone={history.problem.tone} title={history.problem.title} text={history.problem.text}>
          <button type="button" className="fr-button" disabled={p.locked} onClick={p.onTryAgain}>Try again</button>
        </Notice>
      )}
      {unreadable && <Notice tone="warn" title={unreadable.title} text={unreadable.text} />}
      {history.runs === null ? (
        !history.problem && <p className="fr-quiet">The runs show here once FrostSweep has read them.</p>
      ) : history.runs.length === 0 ? (
        <div className="fr-panel fr-panel-main">
          <div className="fr-empty">
            <HistoryIcon className="fr-icon" aria-hidden="true" />
            <h2>No runs yet</h2>
            <p>When you tidy a folder, every move is recorded here, so you can find a file or put it back.</p>
            <button type="button" onClick={p.onChooseFolder} disabled={p.locked} className="fr-button fr-button-main mt-2">Choose a folder to tidy</button>
          </div>
        </div>
      ) : (
        <>
          <div className="fr-panel fr-panel-main">
            <div role="search">
              <label htmlFor={HISTORY_FIELD} className="fr-label ask">Where did it go?</label>
              <div className="fr-line gap-2">
                <div className="fr-field fr-field-large">
                  <Search className="fr-icon" aria-hidden="true" />
                  <input
                    ref={field} id={HISTORY_FIELD} type="search" autoComplete="off" spellCheck={false}
                    aria-describedby={`${HISTORY_FIELD}-hint`} aria-keyshortcuts={keyShortcut('F', p.mac)}
                    value={query} onChange={e => p.onQuery(e.target.value)}
                    onKeyDown={e => { if (e.key === 'Escape' && query) { e.preventDefault(); p.onQuery(''); } }}
                  />
                </div>
                {query && (
                  <button type="button" className="fr-button clear" onClick={() => { p.onQuery(''); field.current?.focus(); }}>
                    <X className="fr-icon fr-icon-small" aria-hidden="true" /> Clear
                  </button>
                )}
              </div>
              <p id={`${HISTORY_FIELD}-hint`} className="fr-hint">Type any part of the old name.</p>
            </div>
            <MovedFileList
              found={waiting ? null : history.found} waiting={waiting} locked={p.locked} notes={p.notes}
              onPutBack={p.onPutBack} onMore={history.showMore}
              platform={p.platform} onShow={p.onShow} onCopyPath={p.onCopyPath}
            />
          </div>
          <RunList runs={history.runs} locked={p.locked} onUndo={p.onUndo} onReceipt={p.onReceipt} />
        </>
      )}
    </>
  );
}
