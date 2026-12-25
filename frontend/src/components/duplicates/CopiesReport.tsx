import { useMemo } from 'react';
import { ChevronDown, CircleCheck, Copy, Shield } from 'lucide-react';
import type { DuplicateReport } from '../../types';
import {
  copiesFootnote, copiesSentences, copySets, lookedAt, noneTitle, setLine, showingCopies, unreadNotice,
} from '../../lib/copies';
import { formatCount } from '../../lib/format';
import { leftAloneCounts, leftAloneList, reasonsLine, showingLine } from '../../lib/plan';
import Notice from '../Notice';
import WhichFiles from '../WhichFiles';
import FileLocation, { type FileActions } from './FileLocation';
import PagedList from './PagedList';

export interface CopiesFound {
  report: DuplicateReport;
  folder: string;      // the folder it is about
  recursive: boolean;  // whether its subfolders were looked in
}

/** The list of files that could not be read, which the button in their notice opens. */
interface UnreadList {
  unreadId: string;
  unreadOpen: boolean;
}

/** What the report says first. It is the part a screen reader hears when the report comes. */
export function CopiesHeading({ found, unreadId, unreadOpen, onToggleUnread }: {
  found: CopiesFound; onToggleUnread: () => void;
} & UnreadList) {
  const { report, folder, recursive } = found;
  const sets = useMemo(() => copySets(report), [report]);
  const [first, rest] = copiesSentences(sets, report.summary.wasted_bytes);
  const unread = unreadNotice(report.unreadable?.length ?? 0);
  return (
    <>
      {sets.length > 0 ? (
        <h2 className="fr-hero">{first}{rest && <>{' '}<span>{rest}</span></>}</h2>
      ) : (
        <div className="outcome">
          <CircleCheck className="fr-icon fr-ok" aria-hidden="true" />
          <div className="fr-grow">
            <h2 className="fr-hero wrap-anywhere">{noneTitle(folder)}</h2>
            {report.summary.files_checked !== undefined && (
              <p className="fr-quiet mt-2">{lookedAt(report.summary.files_checked, recursive)}</p>
            )}
          </div>
        </div>
      )}
      {unread && (
        <Notice tone="warn" title={unread.title} text={unread.text}>
          {/* Its words stay the same when the list opens, so the region is not read out again */}
          <button type="button" className="fr-button fr-button-small" aria-expanded={unreadOpen} aria-controls={unreadId} onClick={onToggleUnread}>
            Show which files
            <ChevronDown className="fr-icon fr-icon-small chevron" aria-hidden="true" />
          </button>
        </Notice>
      )}
    </>
  );
}

/** The files that could not be read, then a row per set of copies with every place a copy is in. */
export function CopiesLists({ found, unreadId, unreadOpen, ...actions }: { found: CopiesFound } & UnreadList & FileActions) {
  const { report, folder } = found;
  const sets = useMemo(() => copySets(report), [report]);
  const unreadable = report.unreadable ?? [];
  const left = report.left_alone;
  return (
    <>
      {unreadable.length > 0 && (
        <div id={unreadId} hidden={!unreadOpen} className="fr-panel lone-list">
          {unreadOpen && (
            <PagedList items={unreadable} keyOf={p => p} className="locs" label="Files that could not be read" showing={showingLine}>
              {path => <FileLocation folder={folder} path={path} {...actions} />}
            </PagedList>
          )}
        </div>
      )}
      {sets.length > 0 && (
        <div className="fr-panel">
          <PagedList items={sets} keyOf={s => s.key} className="fr-list fr-panel-body items copies" label="Files with exact copies" showing={showingLine}>
            {set => (
              <>
                <Copy className="fr-icon" aria-hidden="true" />
                <div className="min-w-0">
                  <h3 className="wrap-anywhere">{set.name}</h3>
                  <p className="fr-note fr-quiet">{setLine(set)}</p>
                  <PagedList items={set.paths} keyOf={p => p} className="locs" label={`Copies of ${set.name}`} showing={showingCopies}>
                    {path => <FileLocation folder={folder} path={path} {...actions} />}
                  </PagedList>
                </div>
              </>
            )}
          </PagedList>
          <p className="fr-panel-foot fr-note fr-quiet">{copiesFootnote(actions.platform, actions.onShow !== null, report.summary.wasted_bytes)}</p>
        </div>
      )}
      {left.total > 0 && (
        <div className="fr-panel aside">
          <Shield className="fr-icon fr-icon-small" aria-hidden="true" />
          <div className="fr-grow">
            Left alone, so not compared: {reasonsLine(leftAloneCounts(left))}.
            {left.items.length > 0 && (
              <WhichFiles
                link list={leftAloneList(folder, left)} about="Files and folders left alone"
                label={left.items.length < left.total ? `Show the first ${formatCount(left.items.length)}` : 'Show which'}
              />
            )}
          </div>
        </div>
      )}
    </>
  );
}
