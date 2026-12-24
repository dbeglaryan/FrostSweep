import { useId, useMemo, useState, type ReactNode } from 'react';
import { Lock, RefreshCw } from 'lucide-react';
import type { CategoryData, UndoRun } from '../types';
import type { Planner } from '../hooks/usePlan';
import { syncNotices, togetherLine } from '../lib/details';
import { baseName, describeError } from '../lib/errors';
import { optionsLine, type TidyOptions } from '../lib/filters';
import type { FolderChoice } from '../lib/folders';
import { planCounts, planTitle } from '../lib/plan';
import type { LastRun } from '../lib/run';
import { keyLabel, keyShortcut } from '../lib/shell';
import { destinations, folderSize, itemsLine, nothingLine, summaryState } from '../lib/summary';
import Notice from '../components/Notice';
import ChangeFolderMenu from '../components/tidy/ChangeFolderMenu';
import PlanNotices from '../components/plan/PlanNotices';
import FolderCard from '../components/tidy/FolderCard';
import LastRunCard from '../components/tidy/LastRunCard';
import OptionsPanel from '../components/tidy/OptionsPanel';
import PlanSummary, { LockLine, LookAgainLink } from '../components/tidy/PlanSummary';
import Welcome from '../components/tidy/Welcome';
import WhereFilesGo from '../components/tidy/WhereFilesGo';

interface Props {
  notice: ReactNode;
  status: ReactNode;          // while the page waits for the file service
  locked: boolean;            // a request is running
  serviceDown: boolean;       // the file service does not answer
  planner: Planner;
  rules: CategoryData[];      // the saved rules, which the plan is made with
  choices: FolderChoice[];    // Welcome's folders
  initial: string | null;     // the one chosen at first
  recent: FolderChoice[];     // the Change folder menu's
  canDrop: boolean;           // the desktop app takes a folder dropped on the window
  computer: string;           // "this PC"
  mac: boolean;
  undoRun: UndoRun | null;    // the latest run, while it can be undone
  lastRun: LastRun | null;    // what else the page knows of that run
  onUndo: () => void;                // asks first
  onSeeMoved: () => void;            // open the receipt of that run
  onLook: (folder: string) => void;  // look through this folder now
  onChooseAnother: () => void;       // the folder picker, then look through what was chosen
  onClearRecent: () => void;
  onLookAgain: () => void;
  onStop: () => void;                // stop looking through, back to what was on screen before
  onReview: () => void;
  onSeeWhy: () => void;              // open the plan of a folder where nothing moves
  onOptions: (next: TidyOptions) => void;
  onEditRule: (rule: string | null) => void;  // Rules opens, at this rule when it is named
  looked: string | null;             // how many files the look has come to
  onSaveReceipt: () => void;
}

/**
 * Tidy (sections 4.6 and 5.1 to 5.7 of the design): Welcome until a folder is chosen, then the
 * folder card and what its plan says. Choosing a folder makes the plan at once. It reads only, and
 * nothing moves until the plan dialog's Move.
 */
export default function TidyView(p: Props) {
  const [optionsOpen, setOptionsOpen] = useState(false);
  const { planner } = p;
  const folder = planner.folder;
  const name = baseName(folder);
  const looking = planner.waiting === 'look';
  const updating = planner.waiting === 'update';
  // While a folder is looked through, or nothing can be asked, the folder stays as it is.
  const cardLocked = p.locked || p.serviceDown || looking;
  const problem = planner.failure && !p.serviceDown ? describeError(planner.failure.error, { doing: 'look', folder }) : null;
  const shown = planner.shown;
  const plan = shown?.plan;
  const noticeId = useId();
  // Once for each plan: with 20,000 files, not again when only the page around them changes.
  const facts = useMemo(() => plan && {
    counts: planCounts(plan), rows: destinations(plan.items), together: togetherLine(plan.items),
    sync: syncNotices(plan, 'summary'),
  }, [plan]);
  const counts = facts?.counts ?? null;
  const items = shown && counts ? itemsLine(folder, counts, undefined, folderSize(shown.plan, shown.choice.recursive)) : undefined;
  const ready = planner.plan !== null && !p.locked && !p.serviceDown;
  // One state at a time decides the summary, the line under it and the rows of where files go.
  const state = summaryState({
    serviceDown: p.serviceDown, waiting: planner.waiting, problem: problem !== null,
    tidied: planner.tidiedWhen !== null, filterProblem: planner.filterProblem !== null, counts,
  });

  const reviewButton = (
    <button
      id="review-plan" type="button" className="btn btn-main" aria-keyshortcuts={keyShortcut('Enter', p.mac)}
      // The focus comes here when looking through ends, so what would leave a synced folder is heard too
      aria-describedby={state === 'plan' && facts?.sync.length ? noticeId : undefined}
      disabled={!ready || counts === null || counts.move === 0} onClick={p.onReview}
    >
      Review the plan
    </button>
  );
  const lookAgain = <LookAgainLink onClick={p.onLookAgain} disabled={p.locked || p.serviceDown} />;

  // The summary card, in the place every state of 5.2 to 5.7 shares, so the page does not jump.
  // Each state is the same card, so its words stay one live region (see PlanSummary).
  let summary: ReactNode = null;
  if (state === 'down') {
    summary = (
      <PlanSummary small={name} title="FrostSweep cannot look through folders until the file service is running.">
        {reviewButton}
        <LockLine />
      </PlanSummary>
    );
  } else if (state === 'looking') {
    summary = (
      <PlanSummary
        looking title={`Looking through ${name}…`} onStop={p.onStop}
        text={planner.finishing ? 'Finishing the last look-through…' : undefined} count={planner.finishing ? null : p.looked}
      />
    );
  } else if (state === 'tidied') {
    summary = (
      <PlanSummary small={`${name} was tidied ${planner.tidiedWhen}.`} title="Look through it again to see if anything new needs sorting.">
        <button id="look-through" type="button" className="btn btn-main" aria-keyshortcuts="F5" disabled={p.locked} onClick={p.onLookAgain}>
          <RefreshCw size={16} aria-hidden="true" /> Look through again
        </button>
        <LockLine />
      </PlanSummary>
    );
  } else if (state === 'filters' && planner.filterProblem) {
    summary = (
      <PlanSummary small={items} title={planner.filterProblem}>
        {reviewButton}
        <LockLine />
        {lookAgain}
      </PlanSummary>
    );
  } else if (state === 'nothing' && counts) {
    summary = (
      <PlanSummary
        small={items} title={updating ? 'Updating the plan…' : 'Nothing needs to move.'}
        text={nothingLine(folder, counts)} busy={updating}
      >
        <button id="choose-another" type="button" className="btn btn-main" disabled={p.locked} onClick={p.onChooseAnother}>
          Choose another folder…
        </button>
        {/* The plan names every item that stays. It has no Move then. */}
        {counts.stay > 0 && <button id="see-why" type="button" className="btn" disabled={!ready} onClick={p.onSeeWhy}>See why</button>}
        {lookAgain}
      </PlanSummary>
    );
  } else if (state === 'plan' && counts) {
    summary = (
      <PlanSummary
        small={items} title={updating ? 'Updating the plan…' : planTitle(counts)} busy={updating}
        notice={facts && <PlanNotices id={noticeId} notices={facts.sync} asked={false} onEditRule={p.onEditRule} />}
      >
        {reviewButton}
        <LockLine />
        {lookAgain}
      </PlanSummary>
    );
  }
  // In 'problem', the notice above says why, and a summary of an earlier plan would no longer be true.

  return (
    <>
      {/* Every view starts with its heading. Tidy's is for screen readers, as the page says the rest,
          but it shows while the keyboard has it, so the focus ring can be seen. Like the other headings,
          the ring fits the word, not the page. */}
      <h1 tabIndex={-1} className="t-title sr-only focus-visible:not-sr-only max-w-fit">Tidy</h1>
      {p.notice}
      {p.undoRun && p.lastRun && (
        <LastRunCard
          run={p.undoRun} last={p.lastRun} locked={p.locked || p.serviceDown}
          onUndo={p.onUndo} onSeeMoved={p.onSeeMoved} onSaveReceipt={p.onSaveReceipt}
        />
      )}
      {p.status}
      {folder === '' ? (
        <Welcome
          choices={p.choices} initial={p.initial} onLook={p.onLook} onChooseAnother={p.onChooseAnother}
          canDrop={p.canDrop} computer={p.computer} locked={p.locked || p.serviceDown}
        />
      ) : (
        <>
          <FolderCard
            folder={folder} isProtected={problem?.kind === 'protected'} service={plan?.synced?.service}
            optionsLine={optionsLine(planner.options, p.rules)} open={optionsOpen}
            onToggle={() => setOptionsOpen(!optionsOpen)} locked={cardLocked}
            menu={(
              <ChangeFolderMenu
                recent={p.recent} onChooseAnother={p.onChooseAnother} onChoose={p.onLook} onClear={p.onClearRecent}
                disabled={cardLocked} shortcut={keyLabel('O', p.mac)} keys={keyShortcut('O', p.mac)}
              />
            )}
          >
            <OptionsPanel
              options={planner.options} onChange={p.onOptions} rules={p.rules} folder={folder} counts={planner.counts}
              locked={cardLocked}
            />
          </FolderCard>
          {/* A folder that cannot be looked through says why in the summary's place */}
          {problem && (
            <Notice tone={problem.tone} title={problem.title} text={problem.text} icon={problem.kind === 'protected' ? Lock : undefined}>
              {problem.action?.id === 'choose-folder' && (
                <button id="look-problem" type="button" className="btn btn-main" disabled={p.locked} onClick={p.onChooseAnother}>
                  {problem.action.label}
                </button>
              )}
              {problem.action?.id === 'try-again' && (
                <button id="look-problem" type="button" className="btn btn-main" disabled={p.locked} onClick={p.onLookAgain}>
                  {problem.action.label}
                </button>
              )}
            </Notice>
          )}
          {/* The summary's words are read out when it appears, and again when the plan changes. */}
          {summary}
          {state === 'looking' && <p className="meta">Looking through never changes anything.</p>}
          {state === 'plan' && facts && (
            <WhereFilesGo
              folder={folder} rows={facts.rows} counts={facts.counts} together={facts.together} updating={updating}
              onEditRules={() => p.onEditRule(null)}
            />
          )}
        </>
      )}
    </>
  );
}
