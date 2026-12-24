import type { ReactNode } from 'react';
import { FolderOpen, Search } from 'lucide-react';
import type { DuplicateReport as Report } from '../types';
import { baseName } from '../lib/errors';
import DuplicateReport from '../components/DuplicateReport';

interface Props {
  notice: ReactNode;
  status: ReactNode;
  locked: boolean;     // a request is running
  folder: string;      // the folder chosen in Tidy
  recursive: boolean;
  onRecursiveChange: (v: boolean) => void;
  onChooseFolder: () => void;
  onFind: () => void;
  report: Report | null;
}

/** Duplicates (section 5.14): a report of exact copies in the folder chosen in Tidy. Nothing here deletes. */
export default function DuplicatesView(props: Props) {
  const folder = props.folder.trim();
  return (
    <>
      <div className="page-head">
        <h1 tabIndex={-1} className="t-title">Duplicates</h1>
        <p className="text-text-2">Find files that are exact copies of each other. FrostSweep only shows copies. It never deletes anything.</p>
      </div>
      {props.notice}
      {props.status}
      {/* Everything a request depends on is locked while it runs */}
      <fieldset disabled={props.locked} className="card p-4 flex flex-wrap items-center gap-3 min-w-0">
        <div className="min-w-0 flex-[1_1_12rem]">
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
            <FolderOpen size={16} /> Choose folder…
          </button>
        )}
        <label className="check">
          <input type="checkbox" checked={props.recursive} onChange={e => props.onRecursiveChange(e.target.checked)} />
          Include subfolders
        </label>
        <button id="look-for-copies" type="button" onClick={props.onFind} disabled={!folder} className="btn btn-main">
          <Search size={16} /> Look for copies
        </button>
      </fieldset>
      <DuplicateReport report={props.report} />
    </>
  );
}
