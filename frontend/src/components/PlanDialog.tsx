import { useEffect, useMemo, useRef, useState } from 'react';
import type { Plan } from '../types';
import { categoryLabel, countFiles, countItems, describeSkip, folderOf, formatSize, groupPlan, relativeTo } from '../lib/plan';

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
  const folderCount = useMemo(() => new Set(plan.items.map(i => folderOf(i.target))).size, [plan]);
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
      className="m-auto rounded-lg p-0 w-[min(960px,94vw)] backdrop:bg-black/60"
      style={{ background: 'var(--bg-card)', color: 'var(--text)', border: '1px solid var(--border)' }}
    >
      <div className="flex flex-col max-h-[86vh]">
        <header className="p-4 space-y-1">
          <h2 id="plan-title" className="text-lg font-semibold">
            {plan.total === 0
              ? 'Nothing to move'
              : `Move ${countFiles(plan.total)} (${formatSize(plan.total_size_bytes)}) into ${folderCount} ${folderCount === 1 ? 'folder' : 'folders'}`}
          </h2>
          <div id="plan-summary" className="space-y-1 text-sm" style={{ color: 'var(--text-muted)' }}>
            <p className="break-all">From {plan.folder}, {recursive ? 'with' : 'without'} its subfolders.</p>
            <p>
              {filterText ? `Filters: ${filterText}. ` : 'No filters. '}
              {plan.filtered_out > 0 && `${countFiles(plan.filtered_out)} left out by the filters.`}
            </p>
          </div>
        </header>

        <div className="flex-1 overflow-y-auto px-4 space-y-2">
          {groups.map(g => (
            <Section
              key={g.category} startOpen={openAll}
              title={categoryLabel(g.category)}
              detail={`${countFiles(g.items.length)}, ${formatSize(g.size)}, to ${g.folders.length === 1 ? g.folders[0] : `${g.folders.length} folders`}`}
              columns={['File', g.folders.length === 1 ? 'New name' : 'New place']}
              count={g.items.length}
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
              title="Left where they are"
              detail={countItems(plan.skipped.length)}
              columns={['File or folder', 'Reason']}
              count={plan.skipped.length}
              row={i => {
                const s = plan.skipped[i];
                return [relativeTo(plan.folder, s.source), describeSkip(s)];
              }}
            />
          )}
        </div>

        <footer className="p-4 flex items-center justify-end gap-2">
          <button ref={cancelRef} onClick={onCancel} className="btn-secondary">
            {plan.total === 0 ? 'Close' : 'Cancel'}
          </button>
          {plan.total > 0 && (
            <button onClick={onApprove} className="btn-success">Move {countFiles(plan.total)}</button>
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
  row: (index: number) => [React.ReactNode, React.ReactNode];
  startOpen: boolean;
}

/** A group that puts at most PAGE more rows on the page at a time. */
function Section({ title, detail, columns, count, row, startOpen }: SectionProps) {
  const [open, setOpen] = useState(startOpen);
  const [shown, setShown] = useState(PAGE);
  const visible = Math.min(shown, count);

  return (
    <section className="rounded-lg" style={{ background: 'var(--bg-input)' }}>
      <button onClick={() => setOpen(!open)} aria-expanded={open} className="w-full text-left px-3 py-2 text-sm break-all">
        <span aria-hidden="true">{open ? '▾' : '▸'}</span> <strong>{title}</strong>{' '}
        <span style={{ color: 'var(--text-muted)' }}>{detail}</span>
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
                  <tr key={i} className="align-top" style={{ borderTop: '1px solid var(--border)' }}>
                    <td className="py-1 pr-3 break-all">{a}</td>
                    <td className="py-1 break-all">{b}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {visible < count && (
            <button onClick={() => setShown(shown + PAGE)} className="btn-secondary text-xs mt-2">
              Show {Math.min(PAGE, count - visible)} more ({(count - visible).toLocaleString('en-US')} not shown)
            </button>
          )}
        </div>
      )}
    </section>
  );
}
