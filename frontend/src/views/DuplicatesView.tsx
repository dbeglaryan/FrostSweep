import { useId, useState, type ReactNode } from 'react';
import { FolderOpen, Search, Square } from 'lucide-react';
import { baseName } from '../lib/errors';
import { CopiesHeading, CopiesLists, type CopiesFound } from '../components/duplicates/CopiesReport';
import type { FileActions } from '../components/duplicates/FileLocation';
import { Spinner } from '../components/tidy/PlanSummary';

interface Props extends FileActions {
  notice: ReactNode;
  status: ReactNode;   // while the page waits for the file service
  locked: boolean;     // a request is running, or the file service does not answer
  looking: boolean;    // the request looks for copies
  count: string | null;  // how far it is
  onStop: () => void;
  folder: string;      // the folder chosen in Tidy
  recursive: boolean;
  onRecursiveChange: (v: boolean) => void;
  onChooseFolder: () => void;
  onFind: () => void;
  found: CopiesFound | null;  // the report about that folder
}

/**
 * Duplicates: a report of exact copies in the folder chosen in Tidy. Nothing here moves or deletes a
 * file: Show in folder is as far as it goes.
 */
export default function DuplicatesView(props: Props) {
  const { found, looking } = props;
  const folder = props.folder.trim();
  const unreadId = useId();
  const [unreadOpen, setUnreadOpen] = useState(false);
  return (
    <>
      <div className="page-head">
        <h1 tabIndex={-1} className="t-title">Duplicates</h1>
        <p className="text-text-2">Find files that are exact copies of each other. FrostSweep only shows copies. It never deletes anything.</p>
      </div>
      {props.notice}
      {props.status}
      {/* Everything a request depends on is locked while it runs, and while none can get an answer */}
      <fieldset disabled={props.locked} className="card look-card">
        <div className="min-w-0">
          {folder ? (
            <>
              <b className="wrap-anywhere">{baseName(folder)}</b>
              <div className="text-xs text-text-2 wrap-anywhere">{folder}</div>
            </>
          ) : (
            <>
              <b>No folder is chosen yet.</b>
              <div className="text-xs text-text-2">Choose one here or in Tidy.</div>
            </>
          )}
        </div>
        {!folder && (
          <button type="button" onClick={props.onChooseFolder} className="btn">
            <FolderOpen size={16} aria-hidden="true" /> Choose folder…
          </button>
        )}
        <label className="check">
          <input type="checkbox" checked={props.recursive} onChange={e => props.onRecursiveChange(e.target.checked)} />
          Include subfolders
        </label>
        <button id="look-for-copies" type="button" onClick={props.onFind} disabled={!folder} className="btn btn-main">
          <Search size={16} aria-hidden="true" /> Look for copies
        </button>
      </fieldset>
      {/* One region from looking to the report: a screen reader reads the new words of a region that
          is there already. How far the look is changes all the time, so that is outside it. */}
      <div className={looking ? 'card summary looking' : 'copies-area'}>
        {looking && <Spinner />}
        <div className="grow min-w-0">
          <div role="status" className={looking ? undefined : 'copies-said'}>
            {looking ? (
              <>
                <h2 className="t-section wrap-anywhere">{`Looking for copies in ${baseName(folder)}…`}</h2>
                <p className="text-text-2">Large folders take a while. Nothing moves or changes.</p>
              </>
            ) : found && (
              <CopiesHeading found={found} unreadId={unreadId} unreadOpen={unreadOpen} onToggleUnread={() => setUnreadOpen(!unreadOpen)} />
            )}
          </div>
          {looking && props.count && <p className="text-text-2">{props.count}</p>}
        </div>
        {looking && (
          <button id="stop-copies" type="button" className="btn" onClick={props.onStop}>
            <Square size={16} aria-hidden="true" /> Stop
          </button>
        )}
      </div>
      {!looking && found && (
        <CopiesLists
          found={found} unreadId={unreadId} unreadOpen={unreadOpen}
          platform={props.platform} onShow={props.onShow} onCopyPath={props.onCopyPath}
        />
      )}
    </>
  );
}
