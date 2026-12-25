import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { flushSync } from 'react-dom';
import { Link, Search, Shield, ShieldCheck } from 'lucide-react';
import { getOrigins } from '../../api/client';
import type { Plan } from '../../types';
import { driveNotice, syncNotices, togetherLine } from '../../lib/details';
import type { Problem } from '../../lib/errors';
import { countFiles, joinAnd } from '../../lib/format';
import { createOrigins } from '../../lib/origins';
import {
  categoryLabel, findIndex, findInPlan, findStatus, moveGroups, PAGE, planCounts, planDescription, planDialogTitle,
  planFooter, startOpen, stayLine, stayRows, targetsOf,
} from '../../lib/plan';
import { keyShortcut } from '../../lib/shell';
import { destinationText } from '../../lib/summary';
import DialogClose from '../DialogClose';
import Notice from '../Notice';
import { ruleIcon } from '../ruleIcons';
import PlanGroup from './PlanGroup';
import PlanNotices from './PlanNotices';
import StayGroup from './StayGroup';

// Find filters the groups this long after the last key, so a long plan is not filtered at every key.
const FIND_DELAY = 150;
// The key of the group of what stays. Every other group is keyed by the folder its files go to.
const STAY = 'stay';

function flip(set: Set<string>, key: string): Set<string> {
  const next = new Set(set);
  if (next.has(key)) next.delete(key); else next.add(key);
  return next;
}

interface Props {
  id: string;               // of the dialog, which is named and described by the parts here
  plan: Plan;
  recursive: boolean;
  filterText: string;       // the sentence of the options that leave files out, or ''
  computer: string;         // "this PC", "this Mac" or "this computer"
  mac: boolean;             // Ctrl is Cmd on a Mac
  problem: Problem | null;  // why Move did not start
  used: boolean;            // the plan can no longer run, so there is no Move
  onApprove: () => void;
  onCancel: () => void;
  onReviewAgain: () => void;                  // the plan closes, and a new one opens when it is made
  onEditRule: (rule: string | null) => void;  // the plan closes and Rules opens, at this rule when it is named
  onAddRule: () => void;    // the same, with a new empty rule
}

/**
 * The plan before anything moves: where each file goes, and what stays where it is and why. Move
 * carries out the whole plan: find and the groups only change what is shown.
 */
export default function ReviewView({
  id, plan, recursive, filterText, computer, mac, problem, used, onApprove, onCancel, onReviewAgain, onEditRule, onAddRule,
}: Props) {
  const findRef = useRef<HTMLInputElement>(null);
  const stayRef = useRef<HTMLButtonElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const toolsRef = useRef<HTMLDivElement>(null);

  // Made once for the plan, so that with 20,000 files nothing goes through all of them again while
  // the dialog is open, except find.
  const counts = useMemo(() => planCounts(plan), [plan]);
  const groups = useMemo(() => moveGroups(plan.items), [plan]);
  const index = useMemo(() => findIndex(plan.folder, groups, plan.skipped), [plan, groups]);
  const service = plan.synced?.service;
  const targets = useMemo(() => targetsOf(plan.items), [plan]);
  const stay = useMemo(
    () => stayRows(plan.folder, plan.skipped, plan.filtered_out, computer, undefined, service, targets), [plan, computer, service, targets]);
  const together = useMemo(() => togetherLine(plan.items), [plan]);
  const notices = useMemo(() => {
    const drive = driveNotice(plan.folder, groups);
    return [...syncNotices(plan, 'plan'), ...(drive ? [drive] : [])];
  }, [plan, groups]);
  const keys = useMemo(() => [...groups.map(g => g.folder), ...(counts.stay > 0 ? [STAY] : [])], [groups, counts]);

  // The groups the person has open, and how many rows each one shows.
  const [open, setOpen] = useState(() => startOpen(keys, plan));
  const [shown, setShown] = useState<Record<string, number>>({});
  // Find: the words in the field, and those the groups are filtered by, 150 ms later. While find
  // shows its matches, each group with one is open unless the person closes it. Emptying the field
  // brings the groups back as they were at once, so a Tab right after it does not skip them.
  const [query, setQuery] = useState('');
  const [applied, setApplied] = useState('');
  const [closedInFind, setClosedInFind] = useState<Set<string>>(() => new Set());
  const [shownInFind, setShownInFind] = useState<Record<string, number>>({});

  useEffect(() => {
    const words = query.trim();
    if (words === '' || words === applied) return;
    const timer = window.setTimeout(() => {
      setApplied(words);
      setClosedInFind(new Set());
      setShownInFind({});
    }, FIND_DELAY);
    return () => window.clearTimeout(timer);
  }, [query, applied]);

  // New matches start at the top of the list, just under the field. The person can have been far down.
  useEffect(() => {
    const body = bodyRef.current;
    const tools = toolsRef.current;
    const list = tools?.nextElementSibling;
    if (applied === '' || !body || !tools || !list) return;
    // The field sticks to the top, so where it begins is where the list does, less its own height
    const start = body.scrollTop + list.getBoundingClientRect().top - body.getBoundingClientRect().top - tools.offsetHeight;
    if (body.scrollTop > start) body.scrollTo({ top: start, behavior: 'instant' });
  }, [applied]);

  const changeQuery = (value: string) => {
    const body = bodyRef.current;
    // Fewer rows would make the dialog lower at every key, and move the field while somebody types
    if (value.trim() === '') body?.style.removeProperty('--body-h');
    else if (query.trim() === '') body?.style.setProperty('--body-h', `${body.offsetHeight}px`);
    setQuery(value);
    if (value.trim() === '') setApplied('');
  };

  const found = useMemo(() => (applied ? findInPlan(index, applied) : null), [index, applied]);
  const foundStay = useMemo(() => (found ? stayRows(plan.folder, found.stay, 0, computer, undefined, service, targets) : null),
    [found, plan, computer, service, targets]);
  const finding = found !== null;

  // Where the files on screen were downloaded from. Nothing is asked once the plan closes, and
  // what came goes with it. The dialog has a new key for each plan, so this is for this plan only.
  const [origins] = useState(() => createOrigins(sources => getOrigins(plan.plan_id, sources)));
  useEffect(() => {
    origins.start();
    return () => origins.stop();
  }, [origins]);

  // Find and Expand all stay at the top of the body while the groups scroll under them. The body
  // keeps their height, so what Tab, See why or Show more brings into view stops below them, also
  // when they wrap at a high zoom or the find status shows.
  useEffect(() => {
    const body = bodyRef.current;
    const tools = toolsRef.current;
    if (!body || !tools) return;
    const keep = () => body.style.setProperty('--tools-h', `${tools.offsetHeight}px`);
    keep();
    if (typeof ResizeObserver === 'undefined') return;
    const watch = new ResizeObserver(keep);
    watch.observe(tools);
    return () => watch.disconnect();
  }, []);

  const outOfDate = problem?.kind === 'out-of-date';

  // The groups on screen: all of them, or while finding those with a match.
  const visible = found ? keys.filter(k => (k === STAY ? found.stay.length > 0 : found.groups.has(k))) : keys;
  const visibleSet = new Set(visible);
  const isOpen = (key: string) => (finding ? !closedInFind.has(key) : open.has(key));
  const allOpen = visible.length > 0 && visible.every(isOpen);

  const toggle = useCallback((key: string) => {
    if (finding) setClosedInFind(prev => flip(prev, key)); else setOpen(prev => flip(prev, key));
  }, [finding]);
  const showMore = useCallback((key: string) => {
    const grow = (prev: Record<string, number>) => ({ ...prev, [key]: (prev[key] ?? PAGE) + PAGE });
    if (finding) setShownInFind(grow); else setShown(grow);
  }, [finding]);
  const toggleAll = () => {
    if (finding) setClosedInFind(allOpen ? new Set(visible) : new Set());
    else setOpen(allOpen ? new Set() : new Set(keys));
  };

  // "See why" opens what stays and goes to it. Find is cleared first, so that every reason shows.
  const seeWhy = () => {
    flushSync(() => {
      changeQuery('');
      setOpen(prev => new Set(prev).add(STAY));
    });
    stayRef.current?.scrollIntoView({ block: 'start' });
    stayRef.current?.focus({ preventScroll: true });
  };

  // Escape clears a field with words in it. In an empty one it closes the dialog, as anywhere else.
  const onFindKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Escape' || query === '') return;
    e.preventDefault();
    changeQuery('');
  };

  return (
    <>
      {/* Plain blocks, not header and footer, so the dialog adds no landmarks to the page. */}
      <div className="fr-dialog-head dlg-head">
        <div>
          <h2 id={`${id}-title`}>{planDialogTitle(counts, plan.total_size_bytes)}</h2>
          <p id={`${id}-desc`} className="wrap-anywhere">
            {planDescription(plan.folder, recursive, filterText, counts.move > 0)}
          </p>
        </div>
        <DialogClose onClick={onCancel} />
      </div>

      <div ref={bodyRef} className="fr-dialog-body dlg-body">
        {/* What needs the person comes first */}
        {problem && (
          <div className="notices">
            <Notice tone={problem.tone} title={problem.title} text={problem.text}>
              {problem.kind === 'destination' ? (
                <button type="button" className="fr-button fr-button-small" onClick={() => onEditRule(null)}>Edit rules</button>
              ) : undefined}
            </Notice>
          </div>
        )}
        <div id={`${id}-notices`}>
          <PlanNotices id={`${id}-leaving`} notices={notices} asked onEditRule={onEditRule} />
        </div>
        <div className="dlg-facts">
          {/* A plan that moves nothing makes no run, so there is nothing to undo either. */}
          {counts.move > 0 && !used && (
            <p>
              <ShieldCheck className="fr-icon fr-icon-small fr-ok" aria-hidden="true" />
              <span><b className="font-medium">Nothing has moved yet.</b> Nothing is replaced or deleted, and you can undo the whole run later.</span>
            </p>
          )}
          {counts.stay > 0 && (
            <p>
              <Shield className="fr-icon fr-icon-small" aria-hidden="true" />
              <span>
                {stayLine(counts)}{' '}
                <button type="button" className="btn-link" onClick={seeWhy}>See why</button>
              </span>
            </p>
          )}
          {together && (
            <p>
              <Link className="fr-icon fr-icon-small" aria-hidden="true" />
              <span>{together}</span>
            </p>
          )}
        </div>

        <div ref={toolsRef} className="dlg-tools">
          <div className="fr-field">
            <Search className="fr-icon fr-icon-small" aria-hidden="true" />
            <label className="sr-only" htmlFor={`${id}-find`}>Find a file in this plan</label>
            <input
              ref={findRef} id={`${id}-find`} type="search" placeholder="Find a file in this plan"
              aria-keyshortcuts={keyShortcut('F', mac)} value={query}
              onChange={e => changeQuery(e.target.value)} onKeyDown={onFindKey}
            />
          </div>
          <button type="button" className="fr-button" onClick={toggleAll} disabled={visible.length === 0}>
            {allOpen ? 'Collapse all' : 'Expand all'}
          </button>
          <p role="status" className="find-status fr-note">{found ? findStatus(applied, found.count) : ''}</p>
        </div>

        <div>
          {groups.map((g, i) => {
            if (!visibleSet.has(g.folder)) return null;
            const match = found?.groups.get(g.folder);
            return (
              <PlanGroup
                key={g.folder} id={`${id}-g${i}`} groupKey={g.folder} folder={plan.folder}
                icon={ruleIcon(g.categories[0])} title={joinAnd(g.categories.map(categoryLabel))}
                destination={destinationText(plan.folder, g.folder)}
                items={match?.items ?? g.items} size={match?.size ?? g.size}
                open={isOpen(g.folder)} shown={(finding ? shownInFind : shown)[g.folder] ?? PAGE}
                onToggle={toggle} onShowMore={showMore} origins={origins}
              />
            );
          })}
          {visibleSet.has(STAY) && (
            <StayGroup
              id={`${id}-stay`} rows={foundStay ?? stay} count={found ? found.stay.length : counts.stay}
              open={isOpen(STAY)} onToggle={() => toggle(STAY)} buttonRef={stayRef}
              onAddRule={onAddRule} onEditRules={() => onEditRule(null)}
            />
          )}
        </div>
      </div>

      <div className="fr-dialog-foot">
        <p>{used ? (outOfDate ? 'Review a new plan to see what changed.' : 'This plan cannot run any more.') : planFooter(counts)}</p>
        <button data-first type="button" onClick={onCancel} className="fr-button">
          {counts.move === 0 || (used && !outOfDate) ? 'Close' : 'Cancel'}
        </button>
        {/* The place of Move, which this plan no longer has */}
        {used && problem?.kind !== 'destination' && (
          <button type="button" onClick={onReviewAgain} className="fr-button fr-button-main">Review a new plan</button>
        )}
        {counts.move > 0 && !used && (
          <button type="button" onClick={onApprove} className="fr-button fr-button-main">Move {countFiles(counts.move)}</button>
        )}
      </div>
    </>
  );
}
