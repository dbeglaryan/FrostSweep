import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import type { JobStatus } from '../api/client';
import type { Plan } from '../types';
import type { Problem } from '../lib/errors';
import { moveGroups } from '../lib/plan';
import {
  itemOf, movingTitle, nowMoving, receiptWords, STOP_LINE, stayedLine, type Phase, type Receipt as ReceiptData,
} from '../lib/run';
import { useSpoken } from '../hooks/useSpoken';
import type { PathActions } from './PathButton';
import MovingView from './plan/MovingView';
import Receipt from './plan/Receipt';
import ReviewView from './plan/ReviewView';

/** What came of saving the receipt: where it is, or why it was not saved. */
export interface Saved {
  words: string;
  problem: Problem | null;
}

interface Props extends PathActions {
  plan: Plan | null;        // null when the page was loaded again while files moved, and lost the plan
  phase?: Phase;
  problem?: Problem | null; // why Move did not start
  job?: JobStatus | null;   // how far the run is, once the file service has said so
  files?: number | null;    // how many files are to move, until then
  receipt?: ReceiptData | null;
  canUndo?: boolean;        // the run of the receipt can be undone
  putBack?: number;         // how many of its files Undo put back since
  recursive: boolean;
  filterText: string;       // the sentence of the options that leave files out, or ''
  computer: string;         // "this PC", "this Mac" or "this computer"
  mac: boolean;             // Ctrl is Cmd on a Mac
  onApprove: () => void;
  onCancel: () => void;     // closes the plan, or the receipt
  onReviewAgain: () => void;
  onEditRule: (rule: string | null) => void;  // the plan closes and Rules opens, at this rule when it is named
  onAddRule: () => void;    // the same, with a new empty rule
  onStop: () => void;
  onUndoAll: () => void;
  onSaveReceipt: () => Promise<Saved | null>; // null when no place was chosen
}

/**
 * One dialog from the plan to the receipt. Nothing moves until Move is pressed. While files move,
 * only Stop ends the run, so nothing closes the dialog then.
 */
export default function PlanDialog({ phase = 'review', problem = null, job = null, receipt = null, files = null, ...p }: Props) {
  const { plan, mac } = p;
  const id = useId();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const running = phase === 'moving' || phase === 'stopping';
  const groups = useMemo(() => (plan && running ? moveGroups(plan.items) : []), [plan, running]);
  const [saved, setSaved] = useState<Saved | null>(null);

  const words = phase === 'moving' ? movingTitle(job, files)
    : phase === 'stopping' ? nowMoving(job, plan && itemOf(plan.items, job), null, true)
      : receipt ? [receiptWords(receipt), receipt.missed.length > 0 ? `${receipt.missed.length} could not move.` : '', stayedLine(receipt.stay)]
        .filter(Boolean).join(' ')
        : problem ? `${problem.title} ${problem.text}` : '';
  const { spoken, say } = useSpoken(words, { phase, problem, running: phase === 'moving', quiet: phase === 'review' && !problem });

  // autoFocus does not work inside a dialog. So each phase marks what takes the focus: Cancel, Stop,
  // the title while the run stops, and Done. React runs effects twice in development, and showModal
  // throws on an open dialog.
  useEffect(() => {
    if (dialogRef.current && !dialogRef.current.open) dialogRef.current.showModal();
    // In a very low window the whole dialog scrolls. The plan opens at its top, not at Cancel, which is
    // at its end. A run begins there too, where the squares are.
    const opens = phase === 'review' || phase === 'moving';
    dialogRef.current?.querySelector<HTMLElement>('[data-first]')?.focus({ preventScroll: opens });
    if (opens) dialogRef.current?.scrollTo(0, 0);
  }, [phase]);

  const save = async () => {
    setSaved(null);
    const next = await p.onSaveReceipt();
    if (!next) return;
    setSaved(next);
    say(next.words);
  };

  // Every way to close the dialog comes here. While files move there is none but Stop.
  const close = () => {
    if (!running) { p.onCancel(); return; }
    dialogRef.current?.querySelector<HTMLElement>('[data-first]')?.focus();
    say(STOP_LINE);
  };
  const onKeyDown = (e: KeyboardEvent<HTMLDialogElement>) => {
    // Enter that is still held down from Move must not press Stop or Done, which take the focus next
    if (e.key === 'Enter' && e.repeat) { e.preventDefault(); return; }
    // Chromium closes a dialog on the second Escape, whatever "cancel" says, unless the key is caught
    if (e.key === 'Escape' && running) { e.preventDefault(); close(); return; }
    if (e.altKey || e.shiftKey || !(mac ? e.metaKey : e.ctrlKey)) return;
    // The page's own keys are off while a dialog is open
    if (e.key.toLowerCase() === 'f') {
      const find = dialogRef.current?.querySelector<HTMLInputElement>('input[type="search"]');
      if (!find) return;
      e.preventDefault();
      find.focus();
      find.select();
    } else if (e.key.toLowerCase() === 's') {
      e.preventDefault();
      if (receipt && receipt.moved !== 0) save();
    }
  };

  return (
    <dialog
      ref={dialogRef}
      // Escape, Cancel and any other close all end in close(). Some Chromium builds never fire
      // "close", so Escape is caught at "cancel" as well. It may run twice, which does no harm.
      onCancel={e => { e.preventDefault(); close(); }}
      onClose={() => { if (running) dialogRef.current?.showModal(); close(); }}
      onKeyDown={onKeyDown}
      aria-labelledby={`${id}-title`}
      aria-describedby={phase === 'review' || phase === 'out-of-date' ? `${id}-desc ${id}-notices` : `${id}-desc`}
      className="fr-dialog fr-panel fr-panel-clear"
    >
      <p role="status" className="sr-only"><span key={spoken.n}>{spoken.words}</span></p>
      {running ? (
        <MovingView
          id={id} plan={plan} groups={groups} job={job} files={files} stopping={phase === 'stopping'} onStop={p.onStop}
        />
      ) : receipt ? (
        <Receipt
          id={id} receipt={receipt} saved={saved} canUndo={p.canUndo === true} putBack={p.putBack ?? 0} mac={mac} platform={p.platform}
          onShow={p.onShow} onOpenFolder={p.onOpenFolder} onCopyPath={p.onCopyPath}
          onUndoAll={p.onUndoAll} onSave={save} onDone={p.onCancel}
        />
      ) : plan && (
        <ReviewView
          id={id} plan={plan} recursive={p.recursive} filterText={p.filterText} computer={p.computer} mac={mac}
          problem={problem} used={phase === 'out-of-date'}
          onApprove={p.onApprove} onCancel={p.onCancel} onReviewAgain={p.onReviewAgain}
          onEditRule={p.onEditRule} onAddRule={p.onAddRule}
        />
      )}
    </dialog>
  );
}
