import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import type { Plan } from '../types';
import { countFiles, countFolders, countItems, formatCount, formatSize } from '../lib/format';
import { categoryLabel, describeSkip, groupPlan, planCounts, planFooter, relativeTo, stayLine } from '../lib/plan';

const PAGE = 200;
const OPEN_ALL_BELOW = 100;

interface Props {
  plan: Plan;
  recursive: boolean;
  filterText: string;
  onApprove: () => void;
  onCancel: () => void;
}

export default function PlanDialog({ plan, recursive, filterText, onApprove, onCancel }: Props) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const groups = useMemo(() => groupPlan(plan.items), [plan]);
  const counts = useMemo(() => planCounts(plan), [plan]);
  const openAll = plan.items.length + plan.skipped.length <= OPEN_ALL_BELOW;

  // React runs effects twice in development, and showModal throws on an open dialog.
  // autoFocus does not work inside a dialog, so Cancel gets focus here.
  useEffect(() => {
    if (dialogRef.current && !dialogRef.current.open) dialogRef.current.showModal();
    cancelRef.current?.focus();
  }, []);

  return (
    <dialog
      ref={dialogRef}
      // Escape, Cancel and any other close all end in onCancel, and the parent then removes the
      // dialog. Some Chromium builds never fire "close", so Escape is caught at "cancel" as well.
      // onCancel may run twice, which does no harm.
      onCancel={e => { e.preventDefault(); onCancel(); }}
      onClose={onCancel}
      aria-labelledby="plan-title"
      aria-describedby="plan-summary"
      className="dialog m-auto w-[min(60rem,calc(100vw-2rem))]"
    >
      <div className="flex flex-col max-h-[86vh]">
        <header className="px-6 pt-5 pb-3 space-y-1">
          <h2 id="plan-title" className="text-xl font-semibold">
            {counts.move === 0
              ? 'Nothing needs to move.'
              : `Move ${countFiles(counts.move)} (${formatSize(plan.total_size_bytes)}) into ${countFolders(counts.folders)}`}
          </h2>
          <div id="plan-summary" className="space-y-1 text-text-2">
            <p className="wrap-anywhere">
              From {plan.folder}, {recursive ? 'with' : 'without'} its subfolders.{' '}
              {filterText || 'No filters.'}
              {counts.move > 0 && ' If a name is taken, a number is added.'}
            </p>
            {counts.stay > 0 && <p>{stayLine(counts)}</p>}
          </div>
        </header>

        <div className="flex-1 overflow-y-auto px-6 pb-4 space-y-2">
          {groups.map(g => (
            <Section
              key={g.category} startOpen={openAll}
              title={categoryLabel(g.category)}
              detail={`to ${g.folders.length === 1 ? g.folders[0] : countFolders(g.folders.length)} · ${countFiles(g.items.length)} · ${formatSize(g.size)}`}
              columns={['File', g.folders.length === 1 ? 'New name' : 'New place']}
              count={g.items.length} counted={countFiles}
              row={i => {
                const item = g.items[i];
                return [
                  relativeTo(plan.folder, item.source),
                  <>{g.folders.length === 1 ? relativeTo(g.folders[0], item.target) : item.target}{item.renamed && <em> (name taken, number added)</em>}</>,
                ];
              }}
            />
          ))}
          {plan.skipped.length > 0 && (
            <Section
              startOpen={openAll}
              title="Stay where they are"
              detail={`nothing here moves · ${countItems(plan.skipped.length)}`}
              columns={['File or folder', 'Why it stays']}
              count={plan.skipped.length} counted={countItems}
              row={i => {
                const s = plan.skipped[i];
                return [relativeTo(plan.folder, s.source), describeSkip(s)];
              }}
            />
          )}
        </div>

        <footer className="px-6 py-3 flex items-center justify-end gap-2 flex-wrap border-t border-line">
          <p className="mr-auto text-text-2">{planFooter(counts)}</p>
          <button ref={cancelRef} onClick={onCancel} className="btn">
            {counts.move === 0 ? 'Close' : 'Cancel'}
          </button>
          {counts.move > 0 && (
            <button onClick={onApprove} className="btn btn-main">Move {countFiles(counts.move)}</button>
          )}
        </footer>
      </div>
    </dialog>
  );
}

interface SectionProps {
  title: string;
  detail: string;
  columns: [string, string];
  count: number;
  counted: (n: number) => string;  // the count with its noun: files, or items for rows that can be folders
  row: (index: number) => [React.ReactNode, React.ReactNode];
  startOpen: boolean;
}

/** A group that puts at most PAGE more rows on the page at a time. */
function Section({ title, detail, columns, count, counted, row, startOpen }: SectionProps) {
  const [open, setOpen] = useState(startOpen);
  const [shown, setShown] = useState(PAGE);
  const visible = Math.min(shown, count);

  return (
    <section className="rounded-panel border border-line">
      <button onClick={() => setOpen(!open)} aria-expanded={open} className="disclosure w-full text-left px-3 py-2 wrap-anywhere">
        <ChevronDown size={16} className={`inline align-[-3px] transition-transform ${open ? '' : '-rotate-90'}`} />{' '}
        <strong>{title}</strong>{' '}
        <span className="text-text-2">{detail}</span>
      </button>
      {open && (
        <div className="px-3 pb-2">
          <table className="w-full text-xs table-fixed" aria-label={title}>
            <thead>
              <tr className="text-left">{columns.map(c => <th key={c} scope="col" className="py-1 pr-3">{c}</th>)}</tr>
            </thead>
            <tbody>
              {Array.from({ length: visible }, (_, i) => {
                const [a, b] = row(i);
                return (
                  <tr key={i} className="align-top border-t border-line">
                    <td className="py-1 pr-3 wrap-anywhere">{a}</td>
                    <td className="py-1 wrap-anywhere">{b}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {visible < count && (
            <div className="flex items-center gap-3 mt-2 flex-wrap">
              <span className="text-xs text-text-2">Showing {formatCount(visible)} of {counted(count)}.</span>
              <button onClick={() => setShown(shown + PAGE)} className="btn text-xs">
                Show {formatCount(Math.min(PAGE, count - visible))} more
              </button>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
