import { useMemo } from 'react';
import { CircleCheck, Info, Save, Shield, Undo2 } from 'lucide-react';
import { showLabel } from '../../lib/copies';
import { describeNotDone, notMovedProblem } from '../../lib/errors';
import { countFiles, joinAnd } from '../../lib/format';
import { categoryLabel, type MoveGroup } from '../../lib/plan';
import { apartNotice, filesIn, putBackLine, receiptText, receiptTitle, stayedLine, type Receipt as ReceiptData } from '../../lib/run';
import { keyShortcut } from '../../lib/shell';
import { destinationText } from '../../lib/summary';
import type { FolderCount } from '../../types';
import DialogClose from '../DialogClose';
import Notice from '../Notice';
import PathButton, { type PathActions } from '../PathButton';
import type { Saved } from '../PlanDialog';
import { ruleIcon } from '../ruleIcons';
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
      <li key={g.folder} className="fr-row">
        <RuleIcon className="fr-icon" aria-hidden="true" />
        <span className="place">
          <span className="fr-medium">{joinAnd(g.categories.map(categoryLabel))}</span>{' '}
          <span className="fr-path fr-faint">{where}</span>
        </span>
        <span className="fr-num fr-quiet">{countFiles(filesIn(g))}</span>
        <PathButton small label={open ? 'Open folder' : 'Copy path'} name={where} act={() => (open ?? paths.onCopyPath)(g.folder)} />
      </li>
    );
  };
  return (
    <>
      <div className="fr-dialog-head dlg-head">
        <div>
          <div className="dlg-outcome">
            <Icon className={ok ? 'fr-icon fr-ok' : 'fr-icon fr-quiet'} aria-hidden="true" />
            <h2 id={`${id}-title`} className="dlg-hero">{receiptTitle(r)}</h2>
          </div>
          <p id={`${id}-desc`} className="wrap-anywhere">{receiptText(r)}</p>
        </div>
        <DialogClose onClick={onDone} />
      </div>
      <div className="fr-dialog-body dlg-body">
        {(missed || apart || saved?.problem) && (
          <div className="notices">
            {saved?.problem && (
              <Notice tone={saved.problem.tone} title={saved.problem.title} text={saved.problem.text}>
                {saved.problem.action?.id === 'try-again' && <button type="button" className="fr-button fr-button-small" onClick={onSave}>Try again</button>}
              </Notice>
            )}
            {missed && (
              <Notice tone="warn" title={missed.title} text={missed.text}>
                {!one ? <WhichFiles label="Show which" list={r.missed.map(d => describeNotDone(d))} about="Files that could not move" />
                  // Only a file whose folder is known, and that is still there, can be shown
                  : one.path !== one.name && one.cause !== 'gone' && paths.onShow && (
                    <PathButton small label={showLabel(paths.platform)} name={one.name} act={() => paths.onShow!(one.path)} />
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
          <div>
            <h3 className="dlg-part">Where they went</h3>
            <div className="fr-panel fr-group"><ul role="list" className="fr-list places-list">{r.groups.map(row)}</ul></div>
          </div>
        )}
        {r.groups === null && r.moved !== 0 && (
          <p className="dlg-inset fr-prose">The answer of the file service did not reach this window, so it cannot list the files here. Save receipt lists every file that moved.</p>
        )}
        {(putBack > 0 || stayed) && (
          <div className="dlg-facts">
            {putBack > 0 && <p><Undo2 className="fr-icon fr-icon-small" aria-hidden="true" /><span>{putBackLine(putBack)}</span></p>}
            {stayed && <p><Shield className="fr-icon fr-icon-small" aria-hidden="true" /><span>{stayed}</span></p>}
          </div>
        )}
      </div>
      <div className="fr-dialog-foot">
        <p className="wrap-anywhere">
          {saved && !saved.problem ? saved.words
            : canUndo ? 'You can undo this run from History, even after a restart.'
              : r.moved === 0 ? 'Nothing moved, so there is nothing to undo.' : ''}
        </p>
        {canUndo && (
          <button type="button" className="fr-button" onClick={onUndoAll}><Undo2 className="fr-icon" aria-hidden="true" /> {putBack > 0 ? 'Put back the rest…' : 'Undo all…'}</button>
        )}
        {r.moved !== 0 && (
          <button type="button" className="fr-button" aria-keyshortcuts={keyShortcut('S', mac)} onClick={onSave}>
            <Save className="fr-icon" aria-hidden="true" /> Save receipt…
          </button>
        )}
        <button data-first type="button" className="fr-button fr-button-main" onClick={onDone}>Done</button>
      </div>
    </>
  );
}
