import { useEffect, useId, useRef, type KeyboardEvent } from 'react';
import { CircleCheck, Info, Square, X } from 'lucide-react';
import type { JobStatus } from '../api/client';
import type { UndoRun } from '../types';
import { useSpoken } from '../hooks/useSpoken';
import { showLabel } from '../lib/copies';
import { baseName, notPutBackProblem, type Problem } from '../lib/errors';
import { countFiles } from '../lib/format';
import {
  doneLine, doneShare, notBackLines, nowPuttingBack, puttingBackTitle, UNDO_STOP_LINE, undoQuestion,
  type UndoPhase, type UndoReport,
} from '../lib/run';
import Notice from './Notice';
import PathButton, { type PathActions } from './PathButton';
import Line from './tidy/Line';
import WhichFiles from './WhichFiles';

interface Props extends Omit<PathActions, 'onOpenFolder'> {
  phase: UndoPhase;
  run: Pick<UndoRun, 'folder' | 'count'> | null;  // null when the page was loaded again, and lost it
  files: number | null;         // how many files go back, until the job says so
  job: JobStatus | null;
  problem: Problem | null;      // why no file went back, so the question is asked again
  report: UndoReport | null;    // what came of it, once done
  changed: boolean;             // files went back since the dialog opened, also with an earlier press
  more: number;                 // the files that can still go back with another press
  onPutBack: () => void;
  onCancel: () => void;
  onStop: () => void;
  onDone: () => void;
  onOpenHistory: () => void;
}

/**
 * Undo in one dialog: the question, how far the files are, and what came of it. Putting files back is
 * safe, so its button is not red. While files go back, only Stop ends it, so nothing closes the dialog.
 */
export default function UndoDialog({ phase, run, files, job, problem, report, changed, more, ...p }: Props) {
  const id = useId();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const opener = useRef<Element | null>(null);
  const running = phase === 'back' || phase === 'stopping';
  const question = run && undoQuestion(run);
  const notBack = report ? notPutBackProblem(report.notBack, { remaining: report.left }) : null;
  const looks = changed && run ? `${baseName(run.folder)} has changed, so FrostSweep looks through it again.` : '';

  const words = phase === 'back' ? puttingBackTitle(job, files)
    : phase === 'stopping' ? nowPuttingBack(job, true)
      : report ? [`${report.title}.`, report.text, report.kept?.title, notBack?.title].filter(Boolean).join(' ')
        : problem ? `${problem.title} ${problem.text}` : '';
  const { spoken, say } = useSpoken(words, { phase, problem, running, quiet: phase === 'ask' && !problem });

  // autoFocus does not work inside a dialog. So each phase marks what takes the focus: Cancel, Stop,
  // the title while it stops, and Done. React runs effects twice in development, and showModal throws
  // on an open dialog.
  useEffect(() => {
    opener.current ??= document.activeElement;
    if (dialogRef.current && !dialogRef.current.open) dialogRef.current.showModal();
    dialogRef.current?.querySelector<HTMLElement>('[data-first]')?.focus();
  }, [phase, problem]);
  // The dialog is taken off the page rather than closed, so the browser gives no focus back. After
  // files went back, the page puts the focus where it goes on.
  const cancelled = useRef(true);
  useEffect(() => { cancelled.current = phase === 'ask' && !changed; });
  useEffect(() => () => {
    if (cancelled.current && opener.current instanceof HTMLElement) opener.current.focus();
  }, []);

  // Every way to close the dialog comes here. While files go back there is none but Stop.
  const close = () => {
    if (!running) { (phase === 'ask' ? p.onCancel : p.onDone)(); return; }
    dialogRef.current?.querySelector<HTMLElement>('[data-first]')?.focus();
    say(UNDO_STOP_LINE);
  };
  const onKeyDown = (e: KeyboardEvent<HTMLDialogElement>) => {
    // Enter that is still held down from Put back must not press Stop or Done, which take the focus next
    if (e.key === 'Enter' && e.repeat) { e.preventDefault(); return; }
    // Chromium closes a dialog on the second Escape, whatever "cancel" says, unless the key is caught
    if (e.key === 'Escape' && running) { e.preventDefault(); close(); }
  };

  const title = phase === 'stopping' ? 'Stopping after the current file…' : phase === 'back' ? puttingBackTitle(job, files)
    : report ? report.title : question?.title;
  const text = running ? nowPuttingBack(job, phase === 'stopping') : report ? report.text : question?.text;
  const missingRun = problem?.kind === 'run-missing';
  const Icon = report?.all ? CircleCheck : Info;
  return (
    <dialog
      ref={dialogRef} role={phase === 'ask' ? 'alertdialog' : undefined}
      className={`dialog small-dlg${report ? ' mid-dlg' : ''}`}
      aria-labelledby={`${id}-title`} aria-describedby={problem ? `${id}-problem ${id}-text` : `${id}-text`}
      // Some Chromium builds never fire "close", so Escape is caught at "cancel" as well
      onCancel={e => { e.preventDefault(); close(); }}
      onClose={() => { if (running) dialogRef.current?.showModal(); close(); }}
      onKeyDown={onKeyDown}
    >
      <p role="status" className="sr-only"><span key={spoken.n}>{spoken.words}</span></p>
      <div className="dlg-head">
        {report && <Icon size={20} aria-hidden="true" className={report.all ? 'dlg-state text-ok' : 'dlg-state text-accent'} />}
        <div className="grow min-w-0">
          {/* Stop cannot be pressed twice, so while it stops the title has the focus */}
          <h2 id={`${id}-title`} data-first={phase === 'stopping' || undefined} tabIndex={-1} className="t-title max-w-fit wrap-anywhere">{title}</h2>
        </div>
        {!running && (
          <button type="button" className="btn btn-icon" aria-label="Close" onClick={close}><X size={16} aria-hidden="true" /></button>
        )}
      </div>
      <div className="small-dlg-text">
        {problem && (
          <div id={`${id}-problem`} className="notices"><Notice tone={problem.tone} title={problem.title} text={problem.text} /></div>
        )}
        {/* A question about a run that is no longer in the history has nothing left to say */}
        {!missingRun && <p id={`${id}-text`}>{text}</p>}
        {running && <div className="overall"><Line name="Progress of putting back" value={doneShare(job)} label={doneLine(job, files ?? 0)} /></div>}
        {report && (notBack || report.kept) && (
          <div className="notices">
            {notBack && (
              <Notice tone={notBack.tone} title={notBack.title} text={notBack.text}>
                {report.notBack.length > 1 && <WhichFiles label="Show which" list={notBackLines(report.notBack)} about={notBack.title} />}
              </Notice>
            )}
            {report.kept && (
              <Notice tone="info" title={report.kept.title} text={report.kept.text}>
                {report.kept.list.length > 0 ? <WhichFiles label="Show which" list={report.kept.list} about={report.kept.title} /> : (
                  <PathButton
                    label={p.onShow ? showLabel(p.platform) : 'Copy path'} name={baseName(report.kept.path)}
                    act={() => (p.onShow ?? p.onCopyPath)(report.kept!.path)}
                  />
                )}
              </Notice>
            )}
          </div>
        )}
      </div>
      <div className="dlg-foot">
        {running && (
          <>
            <p className="msg">{UNDO_STOP_LINE}</p>
            <button data-first={phase === 'back' || undefined} type="button" className="btn" disabled={phase === 'stopping'} onClick={p.onStop}>
              <Square size={16} aria-hidden="true" /> {phase === 'stopping' ? 'Stopping…' : 'Stop'}
            </button>
          </>
        )}
        {phase === 'ask' && run && (
          <>
            {looks && <p className="msg">{looks}</p>}
            <button data-first type="button" className="btn" onClick={p.onCancel}>Cancel</button>
            {missingRun
              ? <button type="button" className="btn btn-main" onClick={p.onOpenHistory}>Open History</button>
              : <button type="button" className="btn btn-main" onClick={p.onPutBack}>Put back {countFiles(run.count)}</button>}
          </>
        )}
        {report && (
          <>
            <p className="msg">{looks}</p>
            {more > 0 && <button type="button" className="btn" onClick={p.onPutBack}>Put back {countFiles(more)}</button>}
            <button data-first type="button" className="btn btn-main" onClick={p.onDone}>Done</button>
          </>
        )}
      </div>
    </dialog>
  );
}
