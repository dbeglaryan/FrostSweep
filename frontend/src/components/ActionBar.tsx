import { Search, ListChecks, Undo2 } from 'lucide-react';
import type { UndoRun } from '../types';
import { countFiles, formatWhen } from '../lib/format';

interface Props {
  onScan: () => void;
  onReview: () => void;
  problem: string | null;
  onUndo: () => void;
  undoRun: UndoRun | null;
  recursive: boolean;
  onRecursiveChange: (v: boolean) => void;
  moveUnknown: boolean;
  onMoveUnknownChange: (v: boolean) => void;
  dupStrategy: string;
  onDupStrategyChange: (v: string) => void;
  loading: boolean;
}

export default function ActionBar(props: Props) {
  return (
    <div className="flex items-center gap-2 flex-wrap">
      <button id="look-through" onClick={props.onScan} disabled={props.loading} className="btn">
        <Search size={16} /> Look through
      </button>
      {/* The one main button on this screen: nothing moves without a reviewed plan */}
      <button id="review-plan" onClick={props.onReview} disabled={props.loading || props.problem !== null}
        aria-describedby={props.problem ? 'review-problem' : undefined} className="btn btn-main">
        <ListChecks size={16} /> Review the plan
      </button>
      <button onClick={props.onUndo} disabled={!props.undoRun || props.loading} className="btn"
        title={props.undoRun ? `Last run: ${formatWhen(props.undoRun.started)}, from ${props.undoRun.folder}` : undefined}>
        <Undo2 size={16} /> {props.undoRun ? `Undo ${countFiles(props.undoRun.count)}` : 'Undo'}
      </button>

      <div className="border-l border-line h-6 mx-1" />

      <label className="check text-xs">
        <input type="checkbox" checked={props.recursive} onChange={e => props.onRecursiveChange(e.target.checked)} />
        Include subfolders
      </label>
      {props.recursive && (
        <label className="check text-xs">
          <input type="checkbox" checked={props.moveUnknown} onChange={e => props.onMoveUnknownChange(e.target.checked)} />
          Also move files that fit no rule
        </label>
      )}

      <select
        aria-label="If a file with the same name is already there"
        value={props.dupStrategy}
        onChange={e => props.onDupStrategyChange(e.target.value)}
        className="input w-auto max-w-full text-xs"
      >
        <option value="Rename">Add a number to the name</option>
        <option value="Skip duplicates">Leave exact copies where they are</option>
      </select>
      {/* Always on the page: a screen reader announces a live region's new text, not a new region */}
      <span id="review-problem" role="status" className="text-xs text-warn">{props.problem ?? ''}</span>
    </div>
  );
}
