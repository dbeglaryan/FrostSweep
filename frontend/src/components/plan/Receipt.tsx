import { useMemo } from 'react';
import { CircleCheck, Info, Save, Shield, Undo2, X } from 'lucide-react';
import { showLabel } from '../../lib/copies';
import { describeNotDone, notMovedProblem } from '../../lib/errors';
import { countFiles, joinAnd } from '../../lib/format';
import { categoryLabel, type MoveGroup } from '../../lib/plan';
import { apartNotice, filesIn, putBackLine, receiptText, receiptTitle, stayedLine, type Receipt as ReceiptData } from '../../lib/run';
import { keyShortcut } from '../../lib/shell';
import { destinationText } from '../../lib/summary';
import type { FolderCount } from '../../types';
import Notice from '../Notice';
import PathButton, { type PathActions } from '../PathButton';
import type { Saved } from '../PlanDialog';
import { ruleIcon } from '../ruleIcons';
import Line from '../tidy/Line';
import WhichFiles from '../WhichFiles';

interface Props extends PathActions {
  id: string;            // of the dialog, which is named and described by the words here
  receipt: ReceiptData;
  saved: Saved | null;   // what came of Save receipt
  canUndo: boolean;
  putBack: number;       // how many of the files Undo put back since
  mac: boolean;
  onUndoAll: () => void;
  onSave: () => void;
  onDone: () => void;
}

/** What the run did: how many files moved and where to, what could not move and why, and what stayed. */
export default function Receipt({ id, receipt: r, saved, canUndo, putBack, mac, onUndoAll, onSave, onDone, ...paths }: Props) {
  const missed = useMemo(() => notMovedProblem(r.missed, r.folder), [r]);
  const apart = apartNotice(r.apart);
  const stayed = stayedLine(r.stay);
  const ok = !r.stopped && r.moved !== 0;
  const Icon = ok ? CircleCheck : Info;
  const one = r.missed.length === 1 ? r.missed[0] : null;
  const row = (g: MoveGroup | FolderCount) => {
    const RuleIcon = ruleIcon(g.categories[0]);
    const where = destinationText(r.folder, g.folder);
    const open = paths.onOpenFolder;
    return (
      <li key={g.folder}>
        <RuleIcon size={16} aria-hidden="true" />
        <span className="name">{joinAnd(g.categories.map(categoryLabel))}</span>
        <span className="dest">{where}</span>
        <span className="cnt">{countFiles(filesIn(g))}</span>
        <PathButton label={open ? 'Open folder' : 'Copy path'} name={where} act={() => (open ?? paths.onCopyPath)(g.folder)} />
        <Line value={1} />
      </li>
    );
  };
  return (
    <>
      <div className="dlg-head">
        <Icon size={20} aria-hidden="true" className={ok ? 'dlg-state text-ok' : 'dlg-state text-accent'} />
        <div className="grow min-w-0">
          <h2 id={`${id}-title`} className="t-title">{receiptTitle(r)}</h2>
          <p id={`${id}-desc`} className="dlg-desc">{receiptText(r)}</p>
        </div>
        <button type="button" className="btn btn-icon" aria-label="Close" onClick={onDone}>
          <X size={16} aria-hidden="true" />
        </button>
      </div>
      <div className="dlg-body">
        {(missed || apart || saved?.problem) && (
          <div className="notices">
            {saved?.problem && (
              <Notice tone={saved.problem.tone} title={saved.problem.title} text={saved.problem.text}>
                {saved.problem.action?.id === 'try-again' && <button type="button" className="btn" onClick={onSave}>Try again</button>}
              </Notice>
            )}
            {missed && (
              <Notice tone="warn" title={missed.title} text={missed.text}>
                {!one ? <WhichFiles label="Show which" list={r.missed.map(d => describeNotDone(d))} about="Files that could not move" />
                  // Only a file whose folder is known, and that is still there, can be shown
                  : one.path !== one.name && one.cause !== 'gone' && paths.onShow && (
                    <PathButton label={showLabel(paths.platform)} name={one.name} act={() => paths.onShow!(one.path)} />
                  )}
              </Notice>
            )}
            {apart && (
              <Notice tone="warn" title={apart.title} text={apart.text}>
                {r.apart.length > 1 && <WhichFiles label="Show which" list={r.apart} about="Files that moved on their own" />}
              </Notice>
            )}
          </div>
        )}
        {r.groups && r.groups.length > 0 && (
          <>
            <h3 className="t-section mb-2">Where they went</h3>
            <ul role="list" className="card went">{r.groups.map(row)}</ul>
          </>
        )}
        {r.groups === null && r.moved !== 0 && (
          <p>The answer of the file service did not reach this window, so it cannot list the files here. Save receipt lists every file that moved.</p>
        )}
        {putBack > 0 && (
          <p className="together">
            <Undo2 size={16} aria-hidden="true" />
            <span>{putBackLine(putBack)}</span>
          </p>
        )}
        {stayed && (
          <p className="together">
            <Shield size={16} aria-hidden="true" />
            <span>{stayed}</span>
          </p>
        )}
      </div>
      <div className="dlg-foot">
        <p className="msg">
          {saved && !saved.problem ? saved.words
            : canUndo ? 'You can undo this run from History, even after a restart.'
              : r.moved === 0 ? 'Nothing moved, so there is nothing to undo.' : ''}
        </p>
        {canUndo && (
          <button type="button" className="btn" onClick={onUndoAll}><Undo2 size={16} aria-hidden="true" /> {putBack > 0 ? 'Put back the rest…' : 'Undo all…'}</button>
        )}
        {r.moved !== 0 && (
          <button type="button" className="btn" aria-keyshortcuts={keyShortcut('S', mac)} onClick={onSave}>
            <Save size={16} aria-hidden="true" /> Save receipt…
          </button>
        )}
        <button data-first type="button" className="btn btn-main" onClick={onDone}>Done</button>
      </div>
    </>
  );
}
