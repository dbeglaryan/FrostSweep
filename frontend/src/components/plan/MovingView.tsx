import type { CSSProperties } from 'react';
import { Check, Square } from 'lucide-react';
import type { JobStatus } from '../../api/client';
import type { Plan } from '../../types';
import { baseName } from '../../lib/errors';
import { joinAnd } from '../../lib/format';
import { categoryLabel, folderOf, type MoveGroup } from '../../lib/plan';
import { groupProgress, groupState, itemOf, movingTitle, nowMoving, STOP_LINE } from '../../lib/run';
import { destinationText } from '../../lib/summary';
import NowLine from '../NowLine';
import PathText from '../PathText';
import { ruleIcon } from '../ruleIcons';
import Squares from '../Squares';

interface Props {
  id: string;               // of the dialog, which is named and described by the words here
  plan: Plan | null;        // null when the page was loaded again meanwhile: then there are no groups
  groups: MoveGroup[];      // the groups of the plan, in its order
  job: JobStatus | null;
  files: number | null;     // how many files are to move, until the job says so
  stopping: boolean;
  onStop: () => void;
}

/** While files move: which file is on its way, how far the run and each group is, and Stop. */
export default function MovingView({ id, plan, groups, job, files, stopping, onStop }: Props) {
  const item = plan ? itemOf(plan.items, job) : null;
  const progress = plan ? groupProgress(plan.items, groups, job) : [];
  const destination = plan && item ? destinationText(plan.folder, folderOf(item.target)) : null;
  return (
    <>
      <div className="fr-dialog-head dlg-head dlg-live">
        <div>
          {/* Stop cannot be pressed twice, so while the run stops the title has the focus */}
          <h2 id={`${id}-title`} data-first={stopping || undefined} tabIndex={-1} className="dlg-hero max-w-fit">
            {stopping ? 'Stopping after the current file…' : movingTitle(job, files)}
          </h2>
          <NowLine id={`${id}-desc`} words={nowMoving(job, item, destination, stopping)} name={job?.file ? baseName(job.file) : null} />
        </div>
        <button data-first={!stopping || undefined} type="button" className="fr-button fr-button-large" disabled={stopping} onClick={onStop}>
          <Square className="fr-icon" aria-hidden="true" /> {stopping ? 'Stopping…' : 'Stop'}
        </button>
      </div>
      <div className="fr-dialog-body dlg-body">
        <div className="dlg-inset"><Squares name="Progress of the move" job={job} files={files} /></div>
        {groups.length > 0 && (
          <div className="fr-panel fr-group">
            <ul role="list" aria-label="Folders the files go to" className="fr-list places-list">
              {groups.map((g, i) => {
                const Icon = ruleIcon(g.categories[0]);
                const { done, started } = progress[i];
                const all = done === g.items.length;
                return (
                  <li key={g.folder} className="fr-row">
                    <Icon className="fr-icon" aria-hidden="true" />
                    <span className="place">
                      <span className="fr-medium">{joinAnd(g.categories.map(categoryLabel))}</span>{' '}
                      <span className="fr-note fr-faint"><PathText before="to " path={destinationText(plan?.folder ?? '', g.folder)} /></span>
                    </span>
                    {/* The words beside it say the same */}
                    <span aria-hidden="true" className="fr-progress" data-state={all ? 'done' : started ? undefined : 'waiting'}>
                      <i style={{ '--value': `${Math.round((done / g.items.length) * 1000) / 10}%` } as CSSProperties} />
                    </span>
                    <span className="place-state fr-note fr-num fr-quiet">
                      {all && <Check className="fr-icon fr-icon-small fr-ok" aria-hidden="true" />}
                      {groupState(progress[i], g.items.length)}
                    </span>
                  </li>
                );
              })}
            </ul>
          </div>
        )}
      </div>
      <div className="fr-dialog-foot"><p>{STOP_LINE}</p></div>
    </>
  );
}
