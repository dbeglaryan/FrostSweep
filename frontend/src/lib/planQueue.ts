// Which plan the Tidy page shows, and when it asks for a new one.
//
// Looking through a folder is making its plan (POST /api/preview). The file service keeps only the
// newest plan it made, and Move carries out a plan only by the id of that one. So the page asks for
// one plan at a time, keeps an answer only if it is for the choice on screen when it comes, and
// offers a plan for review only while it is the newest the file service holds.
//
// Runtime imports name the .ts file, so the unit tests can load this module in Node.
import type { FilterParams, Plan } from '../types';
import type { JobStatus } from '../api/client.ts';
import type { PlanFilters } from './filters.ts';
import { describeError, planStopped, rulesChanged } from './errors.ts';

/** Everything a plan is made from: what POST /api/preview is sent. */
export interface Choice {
  folder: string;
  recursive: boolean;
  filters: PlanFilters;   // with the names of the rules that are not ticked
  moveUnknown: boolean;
  round: number;          // grows each time the person asks to look through a folder, so it is asked again
}

// The same filters written another way are the same choice. An empty list of allowed types lets
// nothing through, so it is kept apart from no list; an empty list of refused types is no filter.
function filterKey(f: PlanFilters) {
  const value = <T>(v: T | null | undefined) => (v == null || v === '' ? null : v);
  return [
    value(f.min_size_mb), value(f.max_size_mb), value(f.after_date), value(f.before_date),
    f.ext_whitelist == null ? null : [...new Set(f.ext_whitelist)].sort(),
    f.ext_blacklist?.length ? [...new Set(f.ext_blacklist)].sort() : null,
    f.leave_categories?.length ? [...new Set(f.leave_categories)].sort() : null,
  ];
}

export function choiceKey(c: Choice): string {
  return JSON.stringify([c.folder, c.recursive, c.moveUnknown, c.round, filterKey(c.filters)]);
}

/**
 * The choice apart from which rules are ticked: plans with the same one count the same files for
 * each rule. `rules` stands for the rules and their file types, so a saved change starts again.
 */
export function countsKey(c: Omit<Choice, 'filters' | 'round'>, typed: FilterParams, rules: string): string {
  return JSON.stringify([c.folder, c.recursive, c.moveUnknown, filterKey(typed), rules]);
}

export interface Shown {
  key: string;
  choice: Choice;
  plan: Plan;
}

export interface PlanState {
  sent: string | null;     // the key of the request on its way; there is one at a time
  latest: string | null;   // the id of the newest plan the file service holds, or null if it holds none
  shown: Shown | null;     // the last plan that was for the choice on screen when it came
  // A choice whose plan could not be made, and why. It is not asked again until the choice changes.
  failed: { key: string; error: unknown } | null;
  // The files of this folder just moved, or did before a restart. Nothing is asked until the person
  // looks through it again or changes an option.
  tidied: { folder: string; round: number } & Tidied | null;
  // The files each rule would move, for "File types to sort". A rule that is not ticked keeps the
  // count of the last plan it was in, as long as the rest of the choice is the same.
  counts: { key: string; byRule: Record<string, number> } | null;
}

export const START: PlanState = { sent: null, latest: null, shown: null, failed: null, tidied: null, counts: null };

export type PlanAction =
  | { type: 'sent'; key: string }
  // wanted: the key of the choice on screen when the answer came
  | { type: 'planned'; key: string; choice: Choice; plan: Plan; wanted: string | null; counts: string; ticked: string[] }
  // again: the request is to be made again, as when the rules changed meanwhile, the plan made way
  // for an Undo or the file service did not answer, so the problem is not kept
  | { type: 'failed'; key: string; wanted: string | null; again: boolean; error: unknown }
  // The file service holds no plan now: a run used it, or the rules were saved.
  | { type: 'used' }
  | { type: 'tidied'; folder: string; round: number } & Tidied
  | { type: 'untidied' };

function countByRule(plan: Plan, ticked: string[]): Record<string, number> {
  const counts: Record<string, number> = Object.fromEntries(ticked.map(name => [name, 0]));
  for (const item of plan.items) counts[item.category] = (counts[item.category] ?? 0) + 1;
  return counts;
}

export function planReducer(s: PlanState, a: PlanAction): PlanState {
  switch (a.type) {
    case 'sent':
      return { ...s, sent: a.key };
    case 'planned': {
      // The file service now holds this plan as its newest, whether or not the page still wants it.
      const next = { ...s, sent: null, latest: a.plan.plan_id };
      if (a.key !== a.wanted) return next;  // made for an older choice: never shown, never reviewed
      const counts = countByRule(a.plan, a.ticked);
      return {
        ...next,
        shown: { key: a.key, choice: a.choice, plan: a.plan },
        failed: null,
        counts: { key: a.counts, byRule: s.counts?.key === a.counts ? { ...s.counts.byRule, ...counts } : counts },
      };
    }
    case 'failed':
      return { ...s, sent: null, failed: a.key === a.wanted && !a.again ? { key: a.key, error: a.error } : s.failed };
    case 'used':
      return { ...s, latest: null };
    case 'tidied':
      return { ...s, latest: null, shown: null, tidied: { folder: a.folder, round: a.round, when: a.when, left: a.left } };
    case 'untidied':
      return s.tidied === null ? s : { ...s, tidied: null };
  }
}

/** What the page keeps of the run that tidied a folder. */
export interface Tidied {
  when: string;  // when it started, as the summary says it
  left: number | null;  // the files a Stop kept it from, 0 when it came to its end, null when their number is not known now
}

/** One request for a plan, and what its answer is filed under. */
export interface PlanRequest {
  key: string;
  choice: Choice;
  counts: string;    // the countsKey of the choice
  ticked: string[];  // the rules that are ticked
  mode: 'look' | 'update';
}

/** Where the answer goes. wanted() is the key of the choice on screen, read when the answer comes. */
export interface PlanReplies {
  wanted: () => string | null;
  dispatch: (a: PlanAction) => void;
  onPlan: (plan: Plan, choice: Choice, mode: 'look' | 'update') => void;
  onProblem: (err: unknown, choice: Choice) => void;
}

/**
 * Ask for one plan and file the answer. Only an answer for the choice on screen when it comes is
 * passed on: a late one, for a choice the person has changed since, never opens the plan dialog,
 * never moves the focus and never shows a problem.
 */
export async function askForPlan(r: PlanRequest, make: (c: Choice) => Promise<Plan>, to: PlanReplies): Promise<void> {
  to.dispatch({ type: 'sent', key: r.key });
  let plan: Plan;
  try {
    plan = await make(r.choice);
  } catch (err) {
    const now = to.wanted();
    // Rules saved meanwhile mean a new plan with them. A plan that made way for something else, such
    // as Undo, is made after it. A file service that does not answer is asked again once it does.
    // None of them is kept as the problem of this choice.
    const quiet = rulesChanged(err) || planStopped(err);
    const again = quiet || describeError(err, { doing: 'look' }).kind === 'service';
    to.dispatch({ type: 'failed', key: r.key, wanted: now, again, error: err });
    if (now === r.key && !quiet) to.onProblem(err, r.choice);
    return;
  }
  const now = to.wanted();
  to.dispatch({ type: 'planned', key: r.key, choice: r.choice, plan, wanted: now, counts: r.counts, ticked: r.ticked });
  if (now === r.key) to.onPlan(plan, r.choice, r.mode);
}

/**
 * End the plan the file service is making, which nobody waits for any more: a large folder would
 * keep the disk busy, and the next plan would wait for it. Only that one: a job that moves files
 * goes on. When this does not work, the plan just ends later, and its answer is dropped as before.
 */
export async function endPlanning(service: {
  getJob: () => Promise<JobStatus>;
  cancelJob: (id: string) => Promise<unknown>;
}): Promise<void> {
  try {
    const { id, kind } = await service.getJob();
    if (kind === 'preview' && id !== null) await service.cancelJob(id);
  } catch {
    // The file service does not answer: the next request says so
  }
}

/** Why the plan for the choice on screen could not be made, or null if nothing went wrong. */
export function failureOf(s: PlanState, key: string | null): { key: string; error: unknown } | null {
  return key !== null && s.failed?.key === key ? s.failed : null;
}

function isTidied(s: PlanState, c: Choice): boolean {
  return s.tidied !== null && s.tidied.folder === c.folder && s.tidied.round === c.round;
}

/**
 * Whether a plan must be asked for. key is null when none can be: no folder is chosen, the filters
 * leave nothing to move, the rules have not loaded or the file service is not running.
 */
export function needsPlan(s: PlanState, key: string | null, c: Choice): boolean {
  if (key === null || s.sent !== null) return false;
  if (s.failed?.key === key || isTidied(s, c)) return false;
  return !(s.shown?.key === key && s.shown.plan.plan_id === s.latest);
}

/** The plan that may be reviewed now, or null: it is for the choice on screen and still the newest. */
export function readyPlan(s: PlanState, key: string | null): Plan | null {
  if (key === null || s.sent !== null || s.shown?.key !== key) return null;
  return s.shown.plan.plan_id === s.latest ? s.shown.plan : null;
}

/**
 * What the page waits for: 'look' while it looks through a folder, 'update' while only the
 * options or the rules changed, so the summary on screen stays, or null when it waits for nothing.
 */
export function waitingFor(s: PlanState, key: string | null, c: Choice): 'look' | 'update' | null {
  if (key === null || readyPlan(s, key) || s.failed?.key === key || isTidied(s, c)) return null;
  return s.shown && s.shown.choice.folder === c.folder && s.shown.choice.round === c.round ? 'update' : 'look';
}

/** The run that just tidied the folder, for the summary, or null. */
export function tidiedBy(s: PlanState, c: Choice): Tidied | null {
  return s.tidied && isTidied(s, c) ? { when: s.tidied.when, left: s.tidied.left } : null;
}
