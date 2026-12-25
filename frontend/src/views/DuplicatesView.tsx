import { useId, useState, type ReactNode } from 'react';
import { Folder, FolderOpen, Search, Square } from 'lucide-react';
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
  const answer = looking || found !== null;
  return (
    <>
      <div className="fr-head">
        <div>
          <h1 tabIndex={-1} className="max-w-fit">Duplicates</h1>
          <p>Find files that are exact copies of each other. FrostSweep only shows copies. It never deletes anything.</p>
        </div>
      </div>
      {props.notice}
      {props.status}
      {/* Everything a request depends on is locked while it runs, and while none can get an answer.
          It is the main panel until there is an answer, which then has that place. */}
      <fieldset disabled={props.locked} className={answer ? 'fr-panel look' : 'fr-panel fr-panel-main look'}>
        <Folder className="fr-icon" aria-hidden="true" />
        <div className="look-folder">
          {folder ? (
            <>
              <b className="look-name">{baseName(folder)}</b>
              <div className="fr-path fr-quiet">{folder}</div>
            </>
          ) : (
            <>
              <b className="look-name">No folder is chosen yet.</b>
              <div className="fr-small fr-quiet">Choose one here or in Tidy.</div>
            </>
          )}
        </div>
        <div className="look-acts">
          {!folder && (
            <button type="button" onClick={props.onChooseFolder} className="fr-button">
              <FolderOpen className="fr-icon fr-icon-small" aria-hidden="true" /> Choose folder…
            </button>
          )}
          <label className="fr-option">
            <input type="checkbox" className="fr-check" checked={props.recursive} onChange={e => props.onRecursiveChange(e.target.checked)} />
            Include subfolders
          </label>
          <button
            id="look-for-copies" type="button" onClick={props.onFind} disabled={!folder}
            className={answer ? 'fr-button' : 'fr-button fr-button-main'}
          >
            <Search className="fr-icon fr-icon-small" aria-hidden="true" /> Look for copies
          </button>
        </div>
      </fieldset>
      {/* One region from looking to the report: a screen reader reads the new words of a region that
          is there already. How far the look is changes all the time, so that is outside it. */}
      <div className={answer ? 'fr-panel fr-panel-main' : undefined}>
        <div className={answer ? 'fr-line fr-wrap items-start' : undefined}>
          <div className={answer ? 'fr-line fr-grow items-start basis-56' : undefined}>
            {looking && <Spinner title />}
            <div className="fr-grow">
              <div role="status" className={looking ? undefined : 'grid gap-4'}>
                {looking ? (
                  <>
                    <h2 className="fr-hero wrap-anywhere">{`Looking for copies in ${baseName(folder)}…`}</h2>
                    <p className="fr-quiet mt-2">Large folders take a while. Nothing moves or changes.</p>
                  </>
                ) : found && (
                  <CopiesHeading found={found} unreadId={unreadId} unreadOpen={unreadOpen} onToggleUnread={() => setUnreadOpen(!unreadOpen)} />
                )}
              </div>
              {looking && props.count && <p className="fr-quiet mt-2">{props.count}</p>}
            </div>
          </div>
          {looking && (
            <button id="stop-copies" type="button" className="fr-button" onClick={props.onStop}>
              <Square className="fr-icon fr-icon-small" aria-hidden="true" /> Stop
            </button>
          )}
        </div>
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
