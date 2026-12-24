import { Check, Square } from 'lucide-react';
import type { JobStatus } from '../../api/client';
import type { Plan } from '../../types';
import { joinAnd } from '../../lib/format';
import { categoryLabel, folderOf, type MoveGroup } from '../../lib/plan';
import { doneLine, doneShare, groupProgress, groupState, itemOf, movingTitle, nowMoving, STOP_LINE } from '../../lib/run';
import { destinationText } from '../../lib/summary';
import { ruleIcon } from '../ruleIcons';
import Line from '../tidy/Line';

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
      <div className="dlg-head">
        <div className="grow min-w-0">
          {/* Stop cannot be pressed twice, so while the run stops the title has the focus */}
          <h2 id={`${id}-title`} data-first={stopping || undefined} tabIndex={-1} className="t-title max-w-fit">
            {stopping ? 'Stopping after the current file…' : movingTitle(job, files)}
          </h2>
          <p id={`${id}-desc`} className="dlg-desc">{nowMoving(job, item, destination, stopping)}</p>
          <div className="overall"><Line name="Progress of the move" value={doneShare(job)} label={doneLine(job, files ?? 0)} /></div>
        </div>
      </div>
      <div className="dlg-body">
        <ul role="list" aria-label="Folders the files go to" className="moving">
          {groups.map((g, i) => {
            const Icon = ruleIcon(g.categories[0]);
            const { done } = progress[i];
            const all = done === g.items.length;
            return (
              <li key={g.folder}>
                <Icon size={16} aria-hidden="true" />
                <span className="name">{joinAnd(g.categories.map(categoryLabel))}</span>
                <span className="dest">to {destinationText(plan?.folder ?? '', g.folder)}</span>
                <span className={all ? 'cnt all' : 'cnt'}>
                  {all && <Check size={16} aria-hidden="true" />}
                  {groupState(progress[i], g.items.length)}
                </span>
                <Line value={done / g.items.length} />
              </li>
            );
          })}
        </ul>
      </div>
      <div className="dlg-foot">
        <p className="msg">{STOP_LINE}</p>
        <button data-first={!stopping || undefined} type="button" className="btn" disabled={stopping} onClick={onStop}>
          <Square size={16} aria-hidden="true" /> {stopping ? 'Stopping…' : 'Stop'}
        </button>
      </div>
    </>
  );
}
