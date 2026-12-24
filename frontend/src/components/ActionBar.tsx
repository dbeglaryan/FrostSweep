import { Search, ListChecks, Undo2, Copy } from 'lucide-react';
import type { UndoRun } from '../types';
import { countFiles } from '../lib/plan';

interface Props {
  onScan: () => void;
  onReview: () => void;
  problem: string | null;
  onUndo: () => void;
  onDetectDuplicates: () => void;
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
      <button onClick={props.onScan} disabled={props.loading} className="btn-primary flex items-center gap-1.5">
        <Search size={15} /> Scan
      </button>
      <button id="review-plan" onClick={props.onReview} disabled={props.loading || props.problem !== null}
        aria-describedby={props.problem ? 'review-problem' : undefined} className="btn-success flex items-center gap-1.5">
        <ListChecks size={15} /> Review plan
      </button>
      <button onClick={props.onUndo} disabled={!props.undoRun || props.loading} className="btn-warning flex items-center gap-1.5"
        title={props.undoRun ? `${props.undoRun.folder}, ${new Date(props.undoRun.started).toLocaleString()}` : undefined}>
        <Undo2 size={15} /> {props.undoRun ? `Undo ${countFiles(props.undoRun.count)}` : 'Undo'}
      </button>
      <button onClick={props.onDetectDuplicates} disabled={props.loading} className="btn-danger flex items-center gap-1.5">
        <Copy size={15} /> Duplicates
      </button>

      <div className="border-l h-6 mx-1" style={{ borderColor: 'var(--border)' }} />

      <label className="flex items-center gap-1.5 text-xs cursor-pointer" style={{ color: 'var(--text-muted)' }}>
        <input type="checkbox" checked={props.recursive} onChange={e => props.onRecursiveChange(e.target.checked)} className="accent-sky-500" />
        Subdirectories
      </label>
      {props.recursive && (
        <label className="flex items-center gap-1.5 text-xs cursor-pointer" style={{ color: 'var(--text-muted)' }}>
          <input type="checkbox" checked={props.moveUnknown} onChange={e => props.onMoveUnknownChange(e.target.checked)} className="accent-sky-500" />
          Also move file types that are in no category
        </label>
      )}

      <select
        aria-label="If a file is already there"
        value={props.dupStrategy}
        onChange={e => props.onDupStrategyChange(e.target.value)}
        className="px-2 py-1.5 rounded text-xs"
        style={{ background: 'var(--bg-input)', color: 'var(--text)', border: '1px solid var(--border)' }}
      >
        <option value="Rename">Name taken: add a number</option>
        <option value="Skip duplicates">Leave identical copies behind</option>
      </select>
      {/* Always on the page: a screen reader announces a live region's new text, not a new region */}
      <span id="review-problem" role="status" className="text-xs" style={{ color: 'var(--warning)' }}>{props.problem ?? ''}</span>
    </div>
  );
}
