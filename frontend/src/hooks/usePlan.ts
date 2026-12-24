import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import * as api from '../api/client';
import type { CategoryData, Plan } from '../types';
import { DEFAULT_OPTIONS, moveUnknownFor, ruleFilters, type TidyOptions } from '../lib/filters';
import {
  START, askForPlan, choiceKey, countsKey, endPlanning, failureOf, needsPlan, planReducer, readyPlan, tidiedWhen, waitingFor,
  type Choice, type Shown,
} from '../lib/planQueue';

/** How long the options must stay the same before the plan is made again (section 4.6). */
export const UPDATE_DELAY_MS = 300;

const NO_RULES: CategoryData[] = [];

export interface PlanEvents {
  /** A plan for the choice on screen came: after a look, or after an update of the options. */
  onPlan: (plan: Plan, choice: Choice, mode: 'look' | 'update') => void;
  /** The plan for the choice on screen could not be made. */
  onProblem: (err: unknown, choice: Choice) => void;
}

interface Inputs {
  rules: CategoryData[] | null;  // the saved rules, which the file service plans with; null until they load
  paused: boolean;               // ask for nothing now, as while files move or in another view
  events: PlanEvents;
}

interface Target {
  folder: string;
  round: number;  // a new one for each look, so looking through the same folder asks again
}

/**
 * The Tidy page's plan (section 4.6 of the design). Choosing a folder makes its plan at once, and
 * the plan is made again 300 ms after the last change of the options. Looking through never moves
 * anything: Move needs the plan's id, and only the plan dialog's Move sends it.
 */
export function usePlan({ rules, paused, events }: Inputs) {
  const [target, setTarget] = useState<Target>({ folder: '', round: 0 });
  // Where Stop goes back to: the folder on screen before the look that is going on.
  const [before, setBefore] = useState<Target | null>(null);
  const [options, setOptionsState] = useState<TidyOptions>(DEFAULT_OPTIONS);
  const [state, dispatch] = useReducer(planReducer, START);
  const rounds = useRef(0);

  const ruleList = rules ?? NO_RULES;
  const { leftOut } = options;
  const { filters, problem } = useMemo(
    () => ruleFilters(options.filters, ruleList, new Set(leftOut)), [options.filters, ruleList, leftOut]);
  const ticked = useMemo(() => ruleList.map(r => r.name).filter(name => !leftOut.includes(name)), [ruleList, leftOut]);
  const moveUnknown = moveUnknownFor(options, ticked);
  const choice = useMemo<Choice>(() => ({
    folder: target.folder, round: target.round, recursive: options.recursive, filters, moveUnknown,
  }), [target, options.recursive, filters, moveUnknown]);
  const key = target.folder !== '' && rules !== null && problem === null ? choiceKey(choice) : null;
  const countsFor = useMemo(() => countsKey(
    { folder: target.folder, recursive: options.recursive, moveUnknown: options.moveUnknown },
    options.filters, JSON.stringify(ruleList.map(r => [r.name, r.extensions])),
  ), [target.folder, options, ruleList]);

  const due = !paused && needsPlan(state, key, choice);
  // Before the rules load, a chosen folder waits to be looked through.
  const waiting = target.folder !== '' && rules === null ? 'look' : waitingFor(state, key, choice);
  const delay = waiting === 'update' ? UPDATE_DELAY_MS : 0;

  // An answer is kept only if it is for the choice on screen when it comes. These are read then.
  const wanted = useRef<string | null>(null);
  const handlers = useRef(events);
  const current = useRef({ target, waiting });
  useEffect(() => {
    wanted.current = key;
    handlers.current = events;
    current.current = { target, waiting };
  });

  // One request at a time. A change of the options clears the timer, so only the last one asks.
  useEffect(() => {
    if (!due || key === null) return;
    const mode = delay > 0 ? 'update' : 'look';
    const timer = window.setTimeout(() => {
      askForPlan(
        { key, choice, counts: countsFor, ticked, mode },
        c => api.makePlan(c.folder, c.recursive, c.filters, c.moveUnknown),
        {
          wanted: () => wanted.current,
          dispatch,
          onPlan: (plan, c, how) => handlers.current.onPlan(plan, c, how),
          onProblem: (err, c) => handlers.current.onProblem(err, c),
        },
      );
    }, delay);
    return () => window.clearTimeout(timer);
  }, [due, key, choice, delay, countsFor, ticked]);

  /** Look through a folder, or the same one again. It starts at once. */
  const look = useCallback((folder: string) => {
    const { target: now, waiting: was } = current.current;
    // Stop goes back to the folder before the first of looks that follow each other.
    if (was !== 'look') setBefore(now);
    rounds.current += 1;
    setTarget({ folder, round: rounds.current });
  }, []);

  /** At the start, the folder of the run that can be undone, as it was left: tidied. */
  const startTidied = useCallback((folder: string, when: string) => {
    if (current.current.target.folder !== '') return;  // a folder was chosen meanwhile
    rounds.current += 1;
    setTarget({ folder, round: rounds.current });
    dispatch({ type: 'tidied', folder, round: rounds.current, when });
  }, []);

  const setOptions = (next: TidyOptions) => {
    setOptionsState(next);
    // A new choice: a folder that was tidied is looked through again with it.
    dispatch({ type: 'untidied' });
  };

  const stop = () => {
    if (before === null) return;
    // The answer on its way is for the look that stopped, so it will not be kept.
    setTarget(before);
    setBefore(null);
    if (state.sent !== null) void endPlanning(api);
  };

  // A plan for anything else that is shown here is for another folder or an earlier look.
  const shown: Shown | null = state.shown && state.shown.choice.folder === target.folder
    && state.shown.choice.round === target.round ? state.shown : null;

  return {
    folder: target.folder,
    options,
    setOptions,
    look,
    lookAgain: () => look(target.folder),
    stop,
    startTidied,
    /** The files of this plan moved: the folder shows as tidied until it is looked through again. */
    markTidied: (c: Choice, when: string) => dispatch({ type: 'tidied', folder: c.folder, round: c.round, when }),
    /** The file service holds no plan now, as after a run or after the rules were saved. */
    planUsed: () => dispatch({ type: 'used' }),
    choice,
    filterProblem: problem,
    ticked,
    /** The plan Review the plan opens: for the choice on screen, and still the file service's newest. */
    plan: readyPlan(state, key),
    shown,
    waiting,
    /** A request for an older choice is still on its way, and the new one waits for it. */
    finishing: state.sent !== null && state.sent !== key,
    busy: state.sent !== null,
    failure: failureOf(state, key),
    tidiedWhen: tidiedWhen(state, choice),
    /** The files each rule would move, for "File types to sort", or null before the first plan. */
    counts: state.counts?.key === countsFor ? state.counts.byRule : null,
  };
}

export type Planner = ReturnType<typeof usePlan>;
