import type { ReactNode } from 'react';
import type { ActivityEntry, FilterParams, ScanStats, UndoRun } from '../types';
import SourcePicker from '../components/SourcePicker';
import ActionBar from '../components/ActionBar';
import FilterPanel from '../components/FilterPanel';
import ProgressBar from '../components/ProgressBar';
import StatsPanel from '../components/StatsPanel';
import FileTypeGrid from '../components/FileTypeGrid';
import ActivityLog from '../components/ActivityLog';

interface Props {
  notice: ReactNode;
  status: ReactNode;
  locked: boolean;  // a request is running
  ready: boolean;   // the rules have loaded
  folder: string;
  recentFolders: string[];
  onFolderChange: (folder: string) => void;
  onChooseFolder: () => void;
  onLook: () => void;
  onReview: () => void;
  filterProblem: string | null;
  undoRun: UndoRun | null;
  onUndo: () => void;
  recursive: boolean;
  onRecursiveChange: (v: boolean) => void;
  moveUnknown: boolean;
  onMoveUnknownChange: (v: boolean) => void;
  dupStrategy: string;
  onDupStrategyChange: (v: string) => void;
  filters: FilterParams;
  onFiltersChange: (f: FilterParams) => void;
  progress: number;
  stats: ScanStats | null;
  extensions: string[];
  selected: Set<string>;
  onSelectedChange: (selected: Set<string>) => void;
  log: ActivityEntry[];
  onClearLog: () => void;
  onSaveReceipt: () => void;
}

/**
 * Tidy (section 4.3): the folder, looking through it, the options and the plan. Until the Tidy page
 * of step 4, it holds the controls the app had before, apart from the rules, which have their view.
 */
export default function TidyView(props: Props) {
  const { selected, onSelectedChange } = props;
  const toggle = (ext: string) => {
    const next = new Set(selected);
    if (next.has(ext)) next.delete(ext); else next.add(ext);
    onSelectedChange(next);
  };

  return (
    <>
      {/* Every view starts with its heading. Tidy's is for screen readers, as the page says the rest,
          but it shows while the keyboard has it, so the focus ring can be seen. Like the other headings,
          the ring fits the word, not the page. */}
      <h1 tabIndex={-1} className="t-title sr-only focus-visible:not-sr-only max-w-fit">Tidy</h1>
      {props.notice}
      {/* Everything a request depends on is locked while it runs */}
      <fieldset disabled={props.locked} className="flex flex-col gap-4 min-w-0">
        <SourcePicker folder={props.folder} recentFolders={props.recentFolders} onFolderChange={props.onFolderChange}
          onChoose={props.onChooseFolder} />
        {/* The log is often below the fold, so the latest line is repeated here */}
        {props.status}
        <ActionBar
          onScan={props.onLook} onReview={props.onReview} problem={props.filterProblem}
          onUndo={props.onUndo} undoRun={props.undoRun}
          recursive={props.recursive} onRecursiveChange={props.onRecursiveChange}
          moveUnknown={props.moveUnknown} onMoveUnknownChange={props.onMoveUnknownChange}
          dupStrategy={props.dupStrategy} onDupStrategyChange={props.onDupStrategyChange}
          loading={props.locked || !props.ready}
        />
        <FilterPanel filters={props.filters} onChange={props.onFiltersChange} />
        {props.locked && <ProgressBar value={props.progress} />}
        {props.stats && <StatsPanel stats={props.stats} />}
        <FileTypeGrid
          extensions={props.extensions} selected={selected} onToggle={toggle}
          onSelectAll={() => onSelectedChange(new Set(props.extensions))}
          onSelectNone={() => onSelectedChange(new Set())}
        />
      </fieldset>
      <ActivityLog entries={props.log} onClear={props.onClearLog} onExport={props.onSaveReceipt} />
    </>
  );
}
