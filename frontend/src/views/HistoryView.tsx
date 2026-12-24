import { useEffect, useRef, type ReactNode } from 'react';
import { History as HistoryIcon, Search, X } from 'lucide-react';
import MovedFileList from '../components/history/MovedFileList';
import RunList from '../components/history/RunList';
import Notice from '../components/Notice';
import type { PathActions } from '../components/PathButton';
import type { History } from '../hooks/useHistory';
import { HISTORY_FIELD, unreadableNotice } from '../lib/history';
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
      <div className="page-head">
        <h1 ref={heading} tabIndex={-1} className="t-title">History</h1>
        <p className="text-text-2">Every run is kept on {p.computer}, so you can find a moved file or put files back.</p>
      </div>
      {p.notice}
      {p.status}
      {history.problem && (
        <Notice tone={history.problem.tone} title={history.problem.title} text={history.problem.text}>
          <button type="button" className="btn" disabled={p.locked} onClick={p.onTryAgain}>Try again</button>
        </Notice>
      )}
      {unreadable && <Notice tone="warn" title={unreadable.title} text={unreadable.text} />}
      {history.runs === null ? (
        !history.problem && <p className="text-text-2">The runs show here once FrostSweep has read them.</p>
      ) : history.runs.length === 0 ? (
        <div className="card empty">
          <HistoryIcon size={16} aria-hidden="true" className="text-text-2" />
          <h2 className="t-section">No runs yet</h2>
          <p className="text-text-2">When you tidy a folder, every move is recorded here, so you can find a file or put it back.</p>
          <button type="button" onClick={p.onChooseFolder} disabled={p.locked} className="btn btn-main">Choose a folder to tidy</button>
        </div>
      ) : (
        <>
          <div role="search" className="field">
            <label htmlFor={HISTORY_FIELD}>Where did it go?</label>
            <div className="find-row">
              <div className="find">
                <Search size={16} aria-hidden="true" />
                <input
                  ref={field} id={HISTORY_FIELD} type="search" className="input" autoComplete="off" spellCheck={false}
                  aria-describedby={`${HISTORY_FIELD}-hint`} aria-keyshortcuts={keyShortcut('F', p.mac)}
                  value={query} onChange={e => p.onQuery(e.target.value)}
                  onKeyDown={e => { if (e.key === 'Escape' && query) { e.preventDefault(); p.onQuery(''); } }}
                />
              </div>
              {query && (
                <button type="button" className="btn" onClick={() => { p.onQuery(''); field.current?.focus(); }}>
                  <X size={16} aria-hidden="true" /> Clear
                </button>
              )}
            </div>
            <span id={`${HISTORY_FIELD}-hint`} className="meta">Type any part of the old name.</span>
          </div>
          <MovedFileList
            found={waiting ? null : history.found} waiting={waiting} locked={p.locked} notes={p.notes}
            onPutBack={p.onPutBack} onMore={history.showMore}
            platform={p.platform} onShow={p.onShow} onCopyPath={p.onCopyPath}
          />
          <RunList runs={history.runs} locked={p.locked} onUndo={p.onUndo} onReceipt={p.onReceipt} />
        </>
      )}
    </>
  );
}
