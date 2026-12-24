import { useState, useEffect, useCallback, useRef, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { Trash2 } from 'lucide-react';
import type {
  ActivityEntry, CategoryData, ConfigResponse, Plan, RuleWarning, UndoRun, LeftAlone,
} from './types';
import * as api from './api/client';
import { describeFilters, leftOutLine, OTHER_RULE, type TidyOptions } from './lib/filters';
import { notShown, reportWords } from './lib/copies';
import { countFiles, formatCount, formatWhen, receiptName } from './lib/format';
import { categoryLabel, leftAloneCounts, planCounts, reasonsLine } from './lib/plan';
import {
  addRecent, firstChoice, readRecent, recentChoices, saveRecent, welcomeChoices, type KnownFolders,
} from './lib/folders';
import type { Choice } from './lib/planQueue';
import {
  describeError, describeNotDone, notMoved, notMovedProblem, notPutBackProblem, ruleFieldProblems, serviceProblem, undoNotDone,
  type Doing, type ErrorContext, type Problem,
} from './lib/errors';
import {
  addDraft, changedDrafts, commitTyped, deleteText, draftsOf, firstProblem, isEmptyDraft, prepareSave,
  readMoveUnknown, renamedLeftOut, savedName, saveMoveUnknown, unsavedLine, type ProblemMap, type RuleDraft, type RuleField,
  type RuleProblems,
} from './lib/rules';
import {
  shortcutActions, statusFor, stripFor, thisComputer, windowTitle, type Busy, type LogLine, type View,
} from './lib/shell';
import { lookingThrough } from './lib/summary';
import { currentPlatform } from './lib/theme';
import { usePlan } from './hooks/usePlan';
import { focusNextRegion, useShortcuts } from './hooks/useShortcuts';
import AppNav from './components/AppNav';
import PromiseStrip from './components/PromiseStrip';
import PlanDialog from './components/PlanDialog';
import Notice from './components/Notice';
import ErrorBoundary from './components/ErrorBoundary';
import ConfirmDialog from './components/ConfirmDialog';
import type { CopiesFound } from './components/duplicates/CopiesReport';
import { ADD_RULE_ID, ruleEditId, ruleFieldId } from './components/rules/ids';
import TidyView from './views/TidyView';
import HistoryView from './views/HistoryView';
import DuplicatesView from './views/DuplicatesView';
import RulesView from './views/RulesView';
import SettingsView from './views/SettingsView';

const LOG_LIMIT = 500;
const DETAIL_LIMIT = 100;
const RETRY_MS = 2000;
const SERVICE_PROBLEM = serviceProblem();
const NO_RULES: CategoryData[] = [];

let logId = 0;

/** The problem on screen and what was being done when it happened. */
interface ShownProblem {
  problem: Problem;
  doing: Doing;
  // The view it shows in, which is where it happened, so its button does what that view does.
  // null shows it in every view, as for rules that could not load.
  view: View | null;
  // For a problem with Undo: the run it is about. Try again only ever puts back that run's files.
  runId?: string;
}

function toCategories(cfg: ConfigResponse): CategoryData[] {
  return cfg.categories.map(name => ({
    name,
    extensions: (cfg.config[name] as string[]) || [],
    destination: (cfg.config[`${name}_location`] as string) || '',
  }));
}

/** Every view starts with its heading (section 8.2 of the design). */
function focusPageHeading() {
  document.querySelector<HTMLElement>('#app-page h1')?.focus();
}

// A control the focus can go to: still on the page and not locked.
function usable(el: Element | null | undefined): el is HTMLElement {
  return el instanceof HTMLElement && el.isConnected && !el.matches(':disabled');
}

export default function App() {
  const [platform] = useState(currentPlatform);
  const mac = platform === 'darwin';
  const [view, setView] = useState<View>('tidy');
  // The folders looked through lately, kept on this computer, or null if none were ever kept.
  const [recent, setRecent] = useState<string[] | null>(readRecent);
  // Downloads and Desktop, from the desktop app. A browser does not know them.
  const [known, setKnown] = useState<KnownFolders | null>(null);
  const [savedCategories, setSavedCategories] = useState<CategoryData[] | null>(null); // null = not loaded yet
  const [ruleWarnings, setRuleWarnings] = useState<RuleWarning[]>([]);
  // The rules as they are on Rules, with the changes that are not saved yet, the one that is being
  // edited, and the messages under its fields.
  const [drafts, setDrafts] = useState<RuleDraft[]>([]);
  const [editing, setEditing] = useState<string | null>(null);
  const [ruleProblems, setRuleProblems] = useState<ProblemMap>(new Map());
  // Goes up each time something on Rules is refused, so the same reason is read out again.
  const [ruleTries, setRuleTries] = useState(0);
  const newRules = useRef(0);
  // The questions of Rules: the rule to delete, and the view to go to without saving.
  const [deleting, setDeleting] = useState<string | null>(null);
  const [leavingFor, setLeavingFor] = useState<View | null>(null);
  // Duplicates has its own subfolder switch, on at first as Tidy's is: once a folder is tidied, its
  // copies are in subfolders.
  const [copiesRecursive, setCopiesRecursive] = useState(true);
  // What the file service is doing for the page. Everything a request depends on is locked meanwhile.
  const [busy, setBusy] = useState<Busy | null>(null);
  const loading = busy !== null;
  const [undoRun, setUndoRun] = useState<UndoRun | null>(null);
  const [undoKnown, setUndoKnown] = useState(false);  // the file service has said what Undo would do
  const [log, setLog] = useState<LogLine[]>([]);
  // The report of copies, with the folder it is about.
  const [copies, setCopies] = useState<CopiesFound | null>(null);
  // The plan dialog's plan, and the choice it was made for.
  const [plan, setPlan] = useState<Plan | null>(null);
  const [planChoice, setPlanChoice] = useState<Choice | null>(null);
  const [shown, setShown] = useState<ShownProblem | null>(null);
  // Whether the latest request found the file service not running. Every view says so until a
  // request gets an answer again (section 5.17).
  const [serviceDown, setServiceDown] = useState(false);
  // The log line with the words of the latest notice. The status line leaves it out even after the
  // notice is gone: the problem was said once, when it happened.
  const [noticeLine, setNoticeLine] = useState<{ id: number; danger: boolean } | null>(null);
  // The words of the latest error, for the alert region. A request clears them when it starts, so
  // the same error is said again when it happens again.
  const [alertWords, setAlertWords] = useState('');
  // Set when the plan closes, by Move, Cancel or Escape, and when looking through finishes.
  // See the effect that reads it, which runs again when focusTick changes.
  const refocusReview = useRef(false);
  const [focusTick, setFocusTick] = useState(0);
  // Set when files moved, so the focus goes to the last-run heading.
  const focusRun = useRef(false);
  // Set when Review the plan was pressed before its plan was ready, so the plan opens when it comes.
  const reviewNext = useRef(false);
  // Set when a look starts, so the focus goes to Stop: the control that started it may be gone,
  // as "Look through again" is, or locked, as Change folder is. Set again on Stop, whose card is
  // gone then, so the focus goes to what is on screen again.
  const focusLook = useRef<'start' | 'stop' | null>(null);
  // Where the focus was when the page locked, which drops it. See the same effect.
  const lockedFrom = useRef<{ view: View; el: HTMLElement | null; back: boolean } | null>(null);
  // Set when the person chooses a view, so its heading takes the focus. A view that opens for any
  // other reason leaves the focus where it is.
  const focusHeading = useRef(false);
  // The control of Rules that takes the focus next, by its id, or '' for the heading: a field that
  // opened, or what is left once a field or a rule is gone.
  const focusRules = useRef<string | null>(null);

  // quiet: another region reads these words, so the status region leaves them out (see statusFor).
  const addLogs = useCallback((messages: string[], level: ActivityEntry['level'], where: View | null, quiet = false) => {
    if (messages.length === 0) return;
    const time = new Date().toLocaleTimeString('en-US', { hour12: false });
    const entries = messages.map(message => ({ id: ++logId, time, message, level, view: where, quiet }));
    setLog(prev => [...prev, ...entries].slice(-LOG_LIMIT));
  }, []);
  const addLog = useCallback((message: string, level: ActivityEntry['level'], where: View | null, quiet = false) => {
    addLogs([message], level, where, quiet);
  }, [addLogs]);

  // Every request tells whether the file service answered it.
  useEffect(() => api.onAnswer(answered => setServiceDown(!answered)), []);

  // A problem shows as a notice at the top of the view where it happened, and its words go to the
  // log. An error is also read out once, by the alert. The technical text goes to the console only
  // (section 6.1 of the design). A folder that cannot be looked through says so in the summary's
  // place instead (inPlace), from the plan's own record of it.
  const report = useCallback((
    err: unknown, ctx: ErrorContext, where: View | null, { runId, inPlace = false }: { runId?: string; inPlace?: boolean } = {},
  ) => {
    const problem = describeError(err, ctx);
    const danger = problem.tone === 'danger';
    console.warn(`FrostSweep: ${problem.title}`, problem.detail);
    addLog(`${problem.title} ${problem.text}`, danger ? 'danger' : 'warning', where);
    setNoticeLine({ id: logId, danger });
    if (danger) setAlertWords(`${problem.title} ${problem.text}`);
    if (problem.kind === 'service') {
      // Without the file service no view works, so its notice shows in every view until it answers.
      setServiceDown(true);
      setShown(null);
    } else if (!inPlace) {
      setShown({ problem, doing: ctx.doing, view: where, runId });
    }
  }, [addLog]);

  const showProblem = (problem: Problem | null, doing: Doing, where: View, runId?: string) => {
    setShown(problem ? { problem, doing, view: where, runId } : null);
  };

  // A request starts: the notice of the last one goes.
  const clearProblem = () => {
    setShown(null);
    setAlertWords('');
  };

  // The page locks while the file service works, and a locked control loses the focus. This keeps
  // where it was, so the focus can go back when the page unlocks.
  const lock = (next: Busy) => {
    const el = document.activeElement;
    lockedFrom.current = {
      view,
      el: el instanceof HTMLElement && el !== document.body ? el : null,
      // A button that moved or put back files gets no focus back: it may now be for another run.
      back: next.doing !== 'move' && next.doing !== 'undo',
    };
    setBusy(next);
  };

  // One summary line, then up to 20 projects and apps kept whole, and folders that could not be
  // read. Hidden, linked and system folders are only counted: a home folder has dozens of them.
  const logLeftAlone = useCallback((left: LeftAlone, where: View, service?: string) => {
    if (left.total === 0) return;
    addLog(`Left alone: ${reasonsLine(leftAloneCounts(left), undefined, service)}.`, 'info', where);
    const folders = left.items.filter(i => i.kind === 'folder');
    addLogs(folders.filter(i => i.reason === 'project' || i.reason === 'app').slice(0, 20)
      .map(i => (i.reason === 'project' && i.detail
        ? `  Kept whole: ${i.path}. It holds ${i.detail}.`
        : `  Kept whole: ${i.path}${i.detail ? ` (${i.detail})` : ''}.`)), 'info', where);
    const unreadable = folders.filter(i => i.reason === 'unreadable').slice(0, 20);
    unreadable.forEach(i => console.warn(`FrostSweep could not read ${i.path}:`, i.detail));
    addLogs(unreadable.map(i => `  Could not read ${i.path}.`), 'warning', where);
  }, [addLog, addLogs]);

  const configReady = savedCategories !== null;
  const changedRules = changedDrafts(drafts, savedCategories ?? NO_RULES);
  const dirty = configReady && changedRules.length > 0;
  const recentList = recent ?? [];

  // The folder looked through goes first in "Recent folders", on this computer.
  const remember = (folder: string) => {
    const next = addRecent(recentList, folder);
    saveRecent(next);
    setRecent(next);
  };
  const clearRecent = () => {
    saveRecent([]);
    setRecent([]);
  };

  // The plan dialog opens on a plan the file service still holds.
  const openPlan = (next: Plan, choice: Choice) => {
    setPlanChoice(choice);
    setPlan(next);
  };

  // The plan for the folder on screen came. Only a look is written to the log, as the options can
  // make a new plan with every change. On Tidy the summary reads the result out, so the status
  // region does not say it again (section 8.2: the summary is read once).
  const planCame = (next: Plan, choice: Choice, mode: 'look' | 'update') => {
    if (mode === 'look') {
      logLeftAlone(next.left_alone, 'tidy', next.synced?.service);
      addLog(`Looked through ${choice.folder}.`, 'success', 'tidy', view === 'tidy');
      remember(choice.folder);
      // When looking through finishes, the focus goes to Review the plan (section 8.2)
      refocusReview.current = true;
      setFocusTick(t => t + 1);
    }
    if (reviewNext.current) {
      reviewNext.current = false;
      if (planCounts(next).move > 0) openPlan(next, choice);
    }
  };
  const lookFailed = (err: unknown, choice: Choice) => {
    reviewNext.current = false;
    report(err, { doing: 'look', folder: choice.folder }, 'tidy', { inPlace: true });
    refocusReview.current = true;
    setFocusTick(t => t + 1);
  };

  // The Tidy page's plan. It is made only while Tidy is on screen and the page waits for nothing
  // else, and never while the plan dialog is open: the plan there must stay the newest.
  const planner = usePlan({
    rules: savedCategories,
    paused: loading || view !== 'tidy' || serviceDown || plan !== null,
    events: { onPlan: planCame, onProblem: lookFailed },
  });
  const folder = planner.folder;
  // What to do with files that fit no rule, as it was left the last time.
  const keptChoice = useRef<(() => void) | null>(() => {
    if (readMoveUnknown()) planner.setOptions({ ...planner.options, moveUnknown: true });
  });
  useEffect(() => {
    keptChoice.current?.();
    keptChoice.current = null;
  }, []);
  const { startTidied } = planner;
  const lookingNow = view === 'tidy' && lookingThrough({ serviceDown, waiting: planner.waiting });

  // Ask the file service what Undo would do. It remembers across reloads and restarts.
  const refreshUndo = useCallback(async (): Promise<UndoRun | null> => {
    try {
      let status = await api.getUndoStatus();
      while (status.busy) {  // a run is still going, for example after a page reload
        await new Promise(resolve => setTimeout(resolve, 1000));
        status = await api.getUndoStatus();
      }
      setUndoRun(status.run);
      setUndoKnown(true);
      return status.run;
    } catch (e) {
      setUndoRun(null);
      // No answer has its own notice. Any other reply, such as an undo record that cannot be
      // opened, is said here: without the words, Undo would only be gone. The notice of what the
      // person just did stays, as it says what happened to their files.
      if (e instanceof api.ApiError && e.status > 0) {
        report(e, { doing: 'check-undo' }, null, { inPlace: true });
        setShown(prev => prev ?? { problem: describeError(e, { doing: 'check-undo' }), doing: 'check-undo', view: null });
      }
      return null;
    }
  }, [report]);

  // The title says where the person is and what FrostSweep is doing (section 4.5 of the design).
  // The desktop app shows it on the window and its taskbar button.
  useEffect(() => {
    document.title = windowTitle(view, folder, busy ?? (lookingNow && folder ? { doing: 'look', folder } : null));
  }, [view, folder, busy, lookingNow]);

  // The next render shows what the focus goes to.
  const focusInRules = (id: string) => {
    focusRules.current = id;
    setFocusTick(t => t + 1);
  };
  const closeRules = () => {
    setEditing(null);
    setRuleProblems(new Map());
    setDrafts(prev => prev.filter(d => !isEmptyDraft(d)));
  };
  const openRule = (id: string, field: RuleField) => {
    setDrafts(prev => prev.filter(d => d.id === id || !isEmptyDraft(d)));
    setEditing(id);
    focusInRules(ruleFieldId(id, field));
  };

  const goTo = (next: View) => {
    if (next === view) { focusPageHeading(); return; }
    focusHeading.current = true;
    setView(next);
    // A rule that was opened and not changed is one row again the next time.
    closeRules();
  };
  // Every way to another view comes through here. Changes on Rules that are not saved ask first;
  // while they are being saved, there is nothing to ask yet.
  const chooseView = (next: View) => {
    if (view === 'rules' && next !== 'rules' && dirty) {
      if (busy === null) setLeavingFor(next);
      return;
    }
    goTo(next);
  };
  useEffect(() => {
    if (!focusHeading.current) return;
    focusHeading.current = false;
    focusPageHeading();
  }, [view]);

  // Rules, with this rule open and the focus in its folder. Without a rule, or when it is no longer
  // there, the heading takes the focus.
  const editRule = (rule: string | null) => {
    chooseView('rules');
    if (rule !== null && drafts.some(d => d.id === rule)) openRule(rule, 'folder');
  };

  // Choosing a folder looks through it at once (section 4.6). Looking through reads only. A problem
  // with the old folder, and its report of copies, are no longer true.
  const lookAt = (path: string) => {
    clearProblem();
    setCopies(null);
    planner.look(path);
    focusLook.current = 'start';
    setFocusTick(t => t + 1);
  };

  // The system's folder picker in the desktop app. A browser has none, so there the path is typed.
  // The page shows the new folder before this returns, so the focus can go to what it enables.
  const chooseFolder = async (): Promise<boolean> => {
    const picked = window.electronAPI?.openFolderDialog
      ? await window.electronAPI.openFolderDialog()
      : prompt('Type the full path of the folder to tidy:');
    if (picked) flushSync(() => lookAt(picked));
    return Boolean(picked);
  };
  // On Duplicates the button that chose the folder may be gone, so the focus goes on to Look for
  // copies. On Tidy it goes to Review the plan once the folder is looked through.
  const chooseFolderHere = () => {
    const where = view;
    chooseFolder().then(picked => {
      if (!picked || where !== 'duplicates') return;
      const next = document.getElementById('look-for-copies');
      if (usable(next)) next.focus(); else focusPageHeading();
    });
  };

  // Load the settings, and keep trying until the file service answers. Undo state comes with them.
  useEffect(() => {
    let stopped = false;
    let timer: number | undefined;
    const load = async (firstTry: boolean) => {
      try {
        const cfg = await api.getConfig();
        if (stopped) return;
        const cats = toCategories(cfg);
        setSavedCategories(cats);
        setDrafts(draftsOf(cats));
        setRuleWarnings(cfg.warnings ?? []);
        if (!firstTry) {
          addLog('Connected to the file service.', 'success', null);
          setShown(prev => (prev?.doing === 'connect' ? null : prev));
        }
      } catch (e) {
        if (stopped) return;
        // The notice stays up while the retries go on, so it is shown once.
        if (firstTry) report(e, { doing: 'connect' }, null);
        timer = window.setTimeout(() => load(false), RETRY_MS);
        return;
      }
      // The list of this computer starts from the file service's, which older versions kept.
      // Separate from the settings: if this failed, a retry would load them over the user's edits.
      api.getRecentFolders().then(r => { if (!stopped) setRecent(prev => prev ?? r.folders); }).catch(() => {});
      // If the latest run can be undone, Tidy opens on it, with its folder tidied (section 4.6).
      refreshUndo().then(run => { if (!stopped && run) startTidied(run.folder, formatWhen(run.started)); });
    };
    load(true);
    return () => { stopped = true; window.clearTimeout(timer); };
  }, [addLog, refreshUndo, report, startTidied]);

  // While the file service does not answer, ask it now and then. Its answer brings every view back.
  useEffect(() => {
    if (!serviceDown) return;
    // Any reply is an answer, also one that says the undo record cannot be opened.
    const answered = () => api.getUndoStatus().then(() => true, e => e instanceof api.ApiError && e.status > 0);
    const timer = window.setInterval(() => { answered().then(yes => { if (yes) refreshUndo(); }); }, RETRY_MS);
    return () => window.clearInterval(timer);
  }, [serviceDown, refreshUndo]);

  // Downloads and Desktop for Welcome. The desktop app says where they are; the page never asks
  // for any other path.
  useEffect(() => {
    const ask = window.electronAPI?.getKnownFolders;
    if (!ask) return;
    let stopped = false;
    ask().then(k => { if (!stopped) setKnown(k); }, () => {});
    return () => { stopped = true; };
  }, []);

  // A folder dropped on the window is looked through, as one chosen is (section 4.6). Only the
  // desktop app can tell where a dropped folder is, so only it takes drops. Taking them also stops
  // the window from opening the dropped file in place of the page.
  const canDrop = typeof window.electronAPI?.getPathForFile === 'function';
  const onDropFolder = useRef<(path: string) => void>(() => {});
  useEffect(() => {
    onDropFolder.current = (path: string) => {
      if (loading || plan !== null || serviceDown) return;
      lookAt(path);
      if (view !== 'tidy') chooseView('tidy');
    };
  });
  useEffect(() => {
    const bridge = window.electronAPI;
    if (!bridge?.getPathForFile) return;
    const files = (e: DragEvent) => e.dataTransfer?.types.includes('Files') ?? false;
    const over = (e: DragEvent) => {
      if (!files(e)) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'link';
    };
    const drop = (e: DragEvent) => {
      if (!files(e)) return;
      e.preventDefault();
      // Only a folder: a dropped file is not a place to tidy.
      const entry = e.dataTransfer?.items[0]?.webkitGetAsEntry();
      const file = e.dataTransfer?.files[0];
      const path = entry?.isDirectory && file ? bridge.getPathForFile(file) : null;
      if (path) onDropFolder.current(path);
    };
    window.addEventListener('dragover', over);
    window.addEventListener('drop', drop);
    return () => {
      window.removeEventListener('dragover', over);
      window.removeEventListener('drop', drop);
    };
  }, []);

  // The page behind an open dialog cannot take focus, and neither can a locked control. So once the
  // dialog is gone and nothing is running, the focus goes where section 8.2 puts it: to Review the
  // plan after the plan closes and after looking through, to the last-run heading after files moved,
  // else back where it was. Only if the page dropped it, though: a person who went on to another
  // control or view keeps their place.
  useEffect(() => {
    if (plan || loading) return;
    const review = refocusReview.current;
    const run = focusRun.current;
    const from = lockedFrom.current;
    const look = focusLook.current;
    refocusReview.current = false;
    focusRun.current = false;
    lockedFrom.current = null;
    focusLook.current = null;
    if ((!review && !run && !from && !look) || (from && from.view !== view)) return;
    const active = document.activeElement;
    const lost = !active || active === document.body || !usable(active);
    if (!lost || document.querySelector('dialog[open]')) return;
    const byId = (id: string) => document.getElementById(id);
    const target = [
      run ? byId('last-run') : null,
      review ? byId('review-plan') : null,
      look === 'start' ? byId('stop-look') : null,
      from?.back ? from.el : null,
      // The control is gone, such as the notice's button, or it moved or put back files.
      view === 'tidy' ? byId('review-plan') : null,
      view === 'tidy' ? byId('look-problem') : null,
      view === 'tidy' ? byId('choose-another') : null,
      view === 'tidy' ? byId('look-through') : null,
      view === 'tidy' ? byId('look-again') : null,
      view === 'tidy' ? byId('stop-look') : null,
      view === 'duplicates' ? byId('look-for-copies') : null,
    ].find(usable);
    if (target) target.focus(); else focusPageHeading();
  }, [plan, loading, view, focusTick]);

  // Look through the folder on screen again (F5). It reads only.
  const handleScan = async () => {
    if (!folder) { addLog('Choose a folder first.', 'warning', 'tidy'); return; }
    clearProblem();
    planner.lookAgain();
    focusLook.current = 'start';
    setFocusTick(t => t + 1);
  };

  // Stop goes back to what was on screen before the look (section 5.2). The card with Stop is gone
  // then, so the focus goes to that state's control. Review the plan waits for a new plan at
  // first, as the look that stopped still answers, so it is often "Look through again".
  const stopLook = () => {
    planner.stop();
    focusLook.current = 'stop';
    setFocusTick(t => t + 1);
  };

  // The rules the file service has now. It drops its plan when they change, so the plan is made
  // again with them.
  const rulesCame = (cfg: ConfigResponse): CategoryData[] => {
    const cats = toCategories(cfg);
    planner.planUsed();
    setSavedCategories(cats);
    setRuleWarnings(cfg.warnings ?? []);
    return cats;
  };

  // Open the plan on screen. Nothing moves here.
  const handleReview = async () => {
    clearProblem();
    const ready = planner.plan;
    if (ready && planner.shown && planCounts(ready).move > 0) {
      openPlan(ready, planner.shown.choice);
    } else {
      // A plan is on its way, as after one that went out of date: it opens when it comes.
      reviewNext.current = planner.waiting !== null;
    }
  };

  const closePlan = () => {
    refocusReview.current = true;
    setPlan(null);
    setPlanChoice(null);
  };

  // Carry out the plan on screen, by its id. Only the plan dialog's Move calls this.
  const handleApprove = async (approved: Plan) => {
    const counts = planCounts(approved);
    const choice = planChoice;
    setPlan(null);
    refocusReview.current = true;
    clearProblem();
    lock({ doing: 'move', count: counts.move });
    let moved = 0;
    try {
      addLog(`Moving ${countFiles(counts.move)}…`, 'info', 'tidy');
      const result = await api.runPlan(approved.plan_id);
      moved = result.total_moved;
      const missed = notMoved(result, approved);
      missed.forEach(d => { if (d.cause === 'other') console.warn(`FrostSweep could not move ${d.path}:`, d.detail); });
      const details = missed.map(d => `  ${describeNotDone(d)}`);
      addLogs(details.slice(0, DETAIL_LIMIT), 'danger', 'tidy');
      if (details.length > DETAIL_LIMIT) addLog(`  … and ${formatCount(details.length - DETAIL_LIMIT)} more`, 'danger', 'tidy');
      const stayed = counts.stay === 0 ? ''
        : counts.stay === 1 ? ' 1 stayed where it was.' : ` ${formatCount(counts.stay)} stayed where they were.`;
      const failed = missed.length > 0 ? ` ${formatCount(missed.length)} could not move.` : '';
      addLog(`Moved ${countFiles(result.total_moved)}.${stayed}${failed}`, missed.length > 0 ? 'warning' : 'success', 'tidy');
      showProblem(notMovedProblem(missed, approved.folder), 'move', 'tidy');
      if (moved > 0) setCopies(null);
    } catch (e) {
      report(e, { doing: 'move', folder: approved.folder }, 'tidy');
    }
    const run = await refreshUndo();
    // The file service holds no plan now. A folder whose files moved shows as tidied, with the
    // last-run card over it; otherwise its plan is made again.
    if (moved > 0 && choice) {
      planner.markTidied(choice, formatWhen(run?.started ?? new Date()));
      focusRun.current = true;
    } else {
      planner.planUsed();
    }
    setBusy(null);
  };

  // Put back the files of this run, from Tidy, from History or from the notice of an earlier try.
  // What goes wrong shows in the view it was pressed in. The file service refuses, and moves
  // nothing, if the run is no longer the latest one that can be undone.
  const undo = async (run: UndoRun) => {
    const where = view;
    clearProblem();
    lock({ doing: 'undo', count: run.count });
    let back = 0;
    try {
      addLog(`Putting back ${countFiles(run.count)}…`, 'info', where);
      const result = await api.undoOrganize(run.id);
      back = result.success;
      if (result.success === 0 && result.failed === 0) {
        addLog('There is nothing to put back.', 'info', where);
      } else {
        const notBack = undoNotDone(result.errors);
        notBack.forEach(d => { if (d.cause === 'other') console.warn('FrostSweep could not put a file back:', d.detail); });
        const details = [
          ...notBack.map(d => `  ${describeNotDone(d, true)}`),
          ...result.conflicts.map(c => `  A newer file was already at ${c.original_path}, so the one put back is ${c.restored_as}.`),
        ];
        addLogs(details.slice(0, DETAIL_LIMIT), 'warning', where);
        if (details.length > DETAIL_LIMIT) addLog(`  … and ${formatCount(details.length - DETAIL_LIMIT)} more`, 'warning', where);
        const failed = result.failed > 0 ? ` ${formatCount(result.failed)} could not be put back.` : '';
        addLog(`Put back ${countFiles(result.success)}.${failed}`, result.failed > 0 ? 'warning' : 'success', where);
        // The button that puts files back is called Undo on Tidy and in History.
        showProblem(notPutBackProblem(notBack, { remaining: result.remaining, button: 'Undo' }), 'undo', where, run.id);
      }
      if (result.success > 0) setCopies(null);
    } catch (e) {
      report(e, { doing: 'undo', folder: run.folder }, where, { runId: run.id });
    }
    await refreshUndo();
    // The folder changed, so Tidy looks through it again (section 4.6). Old numbers never show.
    if (back > 0) planner.look(run.folder);
    setBusy(null);
  };
  // The Undo buttons of Tidy and History: the latest run that can be undone.
  const handleUndo = () => { if (undoRun) undo(undoRun); };

  // The view on screen now, for an answer that comes after the person went on to another view.
  const viewNow = useRef(view);
  useEffect(() => { viewNow.current = view; });

  const handleDetectDuplicates = async () => {
    if (!folder) { addLog('Choose a folder first.', 'warning', 'duplicates'); return; }
    clearProblem();
    setCopies(null);
    lock({ doing: 'copies', folder });
    // The page reads out its own words, so the status region says them only in another view.
    const quiet = () => viewNow.current === 'duplicates';
    try {
      addLog(`Looking for copies in ${folder}…`, 'info', 'duplicates', quiet());
      const result = await api.detectDuplicates(folder, copiesRecursive);
      setCopies({ report: result, folder, recursive: copiesRecursive });
      logLeftAlone(result.left_alone, 'duplicates');
      addLog(reportWords(result, folder), 'success', 'duplicates', quiet());
    } catch (e) {
      report(e, { doing: 'copies', folder }, 'duplicates');
    }
    setBusy(null);
  };

  // Shows a file of the report in its folder. What went wrong is said beside the file.
  const showFile = async (path: string): Promise<string | null> => {
    let answer: 'shown' | 'gone' | 'cannot' = 'cannot';
    try {
      answer = await window.electronAPI!.showInFolder(path);
    } catch (e) {
      console.warn('FrostSweep could not show a file in its folder:', e);
    }
    if (answer === 'shown') return null;
    const words = notShown(answer, path);
    addLog(words, 'warning', 'duplicates');
    return words;
  };
  const copyPath = async (path: string): Promise<string> => {
    let words = 'The path is copied.';
    try {
      await navigator.clipboard.writeText(path);
      addLog(words, 'info', 'duplicates');
    } catch {
      words = `The path could not be copied. It is ${path}`;
      addLog(words, 'warning', 'duplicates');
    }
    return words;
  };

  // Saves the moves of the latest run, as a CSV file.
  const handleExportLog = async () => {
    let savePath: string | null = null;
    if (window.electronAPI?.openSaveDialog) {
      savePath = await window.electronAPI.openSaveDialog(receiptName(new Date()), [
        { name: 'CSV', extensions: ['csv'] },
      ]);
    } else {
      savePath = prompt('Type the full path to save the receipt to:', receiptName(new Date()));
    }
    if (!savePath) return;
    clearProblem();
    try {
      const result = await api.exportLog(savePath);
      addLog(`Saved the receipt to ${result.saved}.`, 'success', 'tidy');
    } catch (e) {
      report(e, { doing: 'receipt' }, 'tidy');
    }
  };

  // Shows the messages at their fields: the first rule with one opens, with the focus in that field.
  const showRuleProblems = (rules: RuleDraft[], problems: ProblemMap) => {
    setDrafts(rules);
    setRuleProblems(problems);
    setRuleTries(n => n + 1);
    const first = firstProblem(rules, problems);
    if (!first) return;
    setEditing(first.id);
    focusInRules(ruleFieldId(first.id, first.field));
  };

  // Saves every rule on the page. What cannot be saved says so at its field and changes nothing.
  const saveRules = async (): Promise<boolean> => {
    clearProblem();
    const ready = prepareSave(drafts);
    if (firstProblem(ready.drafts, ready.problems)) {
      showRuleProblems(ready.drafts, ready.problems);
      return false;
    }
    lock({ doing: 'save-rules' });
    let saved = false;
    try {
      const cats = rulesCame(await api.updateConfig(ready.rules));
      saved = true;
      const at = ready.drafts.findIndex(d => d.id === editing);
      setDrafts(draftsOf(cats));
      setEditing(null);
      setRuleProblems(new Map());
      const leftOut = renamedLeftOut(planner.options.leftOut, ready.drafts);
      if (leftOut.join() !== planner.options.leftOut.join()) planner.setOptions({ ...planner.options, leftOut });
      addLog('Rules saved.', 'success', 'rules');
      focusInRules(at < 0 ? '' : ruleEditId(ready.rules[at].name));
    } catch (e) {
      // The file service names the rules it would not save, by their names on the page.
      const problems = new Map<string, RuleProblems>();
      for (const { rule, field, text } of ruleFieldProblems(e) ?? []) {
        const at = ready.rules.findIndex(r => categoryLabel(r.name) === rule);
        if (at < 0) continue;
        const { id } = ready.drafts[at];
        problems.set(id, { ...problems.get(id), [field]: text });
      }
      if (firstProblem(ready.drafts, problems)) {
        console.warn('FrostSweep could not save the rules:', e);
        showRuleProblems(ready.drafts, problems);
      } else {
        report(e, { doing: 'save-rules' }, 'rules');
      }
    }
    setBusy(null);
    return saved;
  };

  // Ctrl+S, as the save bar, which shows only while there is something to save.
  const handleSaveConfig = () => { if (dirty) saveRules(); };

  const changeRule = (id: string, patch: Partial<RuleDraft>) => {
    setDrafts(prev => prev.map(d => (d.id === id ? { ...d, ...patch } : d)));
    // The message was about what the field held before.
    setRuleProblems(prev => {
      const was = prev.get(id);
      if (!was) return prev;
      const left = { ...was };
      if (patch.name !== undefined) delete left.name;
      if (patch.destination !== undefined) delete left.folder;
      if (patch.typed !== undefined || patch.extensions !== undefined) delete left.types;
      return new Map(prev).set(id, left);
    });
  };
  const addTypes = (id: string) => {
    const rule = drafts.find(d => d.id === id);
    if (!rule) return;
    const { draft, problem } = commitTyped(rule, drafts);
    changeRule(id, { extensions: draft.extensions, typed: draft.typed });
    if (!problem) return;
    setRuleProblems(prev => new Map(prev).set(id, { ...prev.get(id), types: problem }));
    setRuleTries(n => n + 1);
  };
  const addRule = () => {
    newRules.current += 1;
    const { drafts: next, id } = addDraft(drafts.filter(d => !isEmptyDraft(d)), newRules.current);
    setDrafts(next);
    openRule(id, 'name');
  };
  const closeRule = () => {
    const rule = drafts.find(d => d.id === editing);
    setEditing(null);
    setDrafts(prev => prev.filter(d => !isEmptyDraft(d)));
    focusInRules(rule && !isEmptyDraft(rule) ? ruleEditId(rule.id) : ADD_RULE_ID);
  };
  const discardRules = () => {
    const open = savedCategories?.some(r => r.name === editing) ? editing : null;
    clearProblem();
    closeRules();
    setDrafts(draftsOf(savedCategories ?? NO_RULES));
    focusInRules(open !== null ? ruleEditId(open) : '');
  };
  // The system's folder picker, as for the folder to tidy. A browser has none, so there the path is typed.
  const chooseRuleFolder = async (id: string) => {
    const picked = window.electronAPI?.openFolderDialog
      ? await window.electronAPI.openFolderDialog()
      : prompt('Type the full path of the folder for this rule:');
    if (picked) changeRule(id, { destination: picked });
  };

  // A new rule was never saved, so it only leaves the page. A saved one asks first.
  const askDelete = (id: string) => {
    if (drafts.find(d => d.id === id)?.saved != null) { setDeleting(id); return; }
    closeRules();
    setDrafts(prev => prev.filter(d => d.id !== id));
    focusInRules(ADD_RULE_ID);
  };
  // Only this rule goes. Changes to other rules stay on the page as they are, not saved.
  const deleteRule = async (rule: RuleDraft) => {
    setDeleting(null);
    if (rule.saved === null) return;
    clearProblem();
    lock({ doing: 'save-rules' });
    try {
      // A name with a slash, which an older version could save, does not fit in the address of the
      // rule, so then the other rules are saved as they are, without it.
      const inAddress = !/[/\\]|^\.+$/.test(rule.saved);
      rulesCame(inAddress ? await api.deleteRule(rule.saved)
        : await api.updateConfig((savedCategories ?? NO_RULES).filter(r => r.name !== rule.saved)));
      setDrafts(prev => prev.filter(d => d.id !== rule.id));
      setEditing(null);
      setRuleProblems(prev => new Map(prev).set(rule.id, {}));
      addLog(`Deleted the ${categoryLabel(rule.saved)} rule.`, 'success', 'rules');
      focusInRules('');
    } catch (e) {
      report(e, { doing: 'delete-rule' }, 'rules');
    }
    setBusy(null);
  };

  // Leave Rules with the question answered: the changes are saved first, or dropped.
  const leaveRules = async (next: View, save: boolean) => {
    setLeavingFor(null);
    if (save && !(await saveRules())) return;
    if (!save) {
      clearProblem();
      setDrafts(draftsOf(savedCategories ?? NO_RULES));
    }
    focusRules.current = null;
    goTo(next);
  };

  // The options of Tidy. What to do with files that fit no rule is also on Rules, and it is kept on
  // this computer, so it lasts until the person changes it.
  const setOptions = (next: TidyOptions) => {
    if (next.moveUnknown !== planner.options.moveUnknown) saveMoveUnknown(next.moveUnknown);
    planner.setOptions(next);
  };

  // The control of Rules that opened or is left takes the focus, once the page is unlocked and no
  // question is open.
  useEffect(() => {
    if (loading || focusRules.current === null || document.querySelector('dialog[open]')) return;
    const id = focusRules.current;
    focusRules.current = null;
    if (view !== 'rules') return;
    const el = document.getElementById(id);
    if (usable(el)) el.focus(); else focusPageHeading();
  }, [loading, view, focusTick]);

  // Review the plan can be pressed: a plan for the choice on screen moves something.
  const canReview = planner.plan !== null && planCounts(planner.plan).move > 0 && !serviceDown;

  // The keys of section 8.1 that have something to do yet. Each works only where its button does,
  // and only while that button can be pressed. None of them moves or puts back files.
  useShortcuts(shortcutActions(
    {
      view, locked: loading || (view === 'tidy' && (serviceDown || planner.waiting === 'look')),
      ready: configReady, folder, canReview,
    },
    {
      chooseView,
      // The folder belongs to Tidy and Duplicates, so from elsewhere a chosen folder opens Tidy.
      chooseFolder: () => {
        chooseFolder().then(picked => { if (picked && view !== 'tidy' && view !== 'duplicates') chooseView('tidy'); });
      },
      lookAgain: handleScan,
      review: handleReview,
      save: handleSaveConfig,
      focusRegion: focusNextRegion,
    },
  ), mac);

  // The notice's button, for the actions this page can do yet. Restart file service and Show which
  // come with the steps that add them; until then the notice has no button. The focus then goes
  // where the request that the button starts puts it.
  const actionFor = (s: ShownProblem): (() => void) | null => {
    const id = s.problem.action?.id;
    if (id === 'choose-folder') return chooseFolderHere;
    if (id === 'review-again') return handleReview;
    if (id === 'open-history') return () => chooseView('history');
    if (id === 'try-again') {
      if (s.doing === 'undo') {
        // Only the run the notice is about, and only while it is still the latest one that can be
        // undone. Any other run needs its own Undo.
        return undoRun && undoRun.id === s.runId ? () => undo(undoRun) : null;
      }
      if (s.doing === 'check-undo') {
        return () => {
          clearProblem();
          // This button goes with its notice, and nothing locks the page meanwhile.
          refreshUndo().then(() => { if (!usable(document.activeElement) || document.activeElement === document.body) focusPageHeading(); });
        };
      }
      // A plan runs once, so trying a move again starts from a new plan, which needs approval.
      const again: Partial<Record<Doing, () => void>> = {
        look: handleScan, plan: handleReview, move: handleReview,
        copies: handleDetectDuplicates, 'save-rules': () => { saveRules(); }, receipt: handleExportLog,
      };
      return again[s.doing] ?? null;
    }
    return null;
  };

  // Without the file service no view works, so its notice comes first, in every view.
  const here = !serviceDown && shown !== null && (shown.view === null || shown.view === view) ? shown : null;
  const shownProblem = serviceDown ? SERVICE_PROBLEM : here?.problem ?? null;
  const noticeAction = here ? actionFor(here) : null;
  const notice = shownProblem && (
    <Notice tone={shownProblem.tone} title={shownProblem.title} text={shownProblem.text}>
      {noticeAction && shownProblem.action && (
        <button onClick={noticeAction} disabled={loading} className="btn">{shownProblem.action.label}</button>
      )}
    </Notice>
  );
  const status = statusFor({
    view, last: log.at(-1), noticeLine,
    // Until the rules load, the line says the page is waiting, unless a notice already says why.
    connecting: !configReady && !serviceDown && shown?.doing !== 'connect',
  });
  // The words on screen, as plain text: the region below reads them out.
  const statusLine = status.visible ? <p className="text-xs wrap-anywhere text-text-2">{status.visible}</p> : null;

  const rules = savedCategories ?? NO_RULES;
  const choices = welcomeChoices(known, recentList);
  let page: ReactNode;
  if (view === 'history') {
    page = (
      <HistoryView
        notice={notice} status={statusLine} computer={thisComputer(platform)} known={undoKnown} run={undoRun}
        locked={loading} onUndo={handleUndo}
        onChooseFolder={() => { chooseView('tidy'); chooseFolder(); }}
      />
    );
  } else if (view === 'duplicates') {
    page = (
      <DuplicatesView
        // The page has words of its own for what it finds, so the line shows only while it connects.
        notice={notice} status={configReady ? null : statusLine} locked={loading} looking={busy?.doing === 'copies'}
        folder={folder} recursive={copiesRecursive} onRecursiveChange={v => { setCopiesRecursive(v); setCopies(null); }}
        onChooseFolder={chooseFolderHere} onFind={handleDetectDuplicates}
        found={copies?.folder === folder ? copies : null}
        platform={platform} onShow={window.electronAPI?.showInFolder ? showFile : null} onCopyPath={copyPath}
      />
    );
  } else if (view === 'rules') {
    page = (
      <RulesView
        notice={notice} status={statusLine} platform={platform} mac={mac} locked={loading} ready={configReady} dirty={dirty}
        folder={folder} rules={drafts} saved={rules} warnings={ruleWarnings} editing={editing} problems={ruleProblems}
        tries={ruleTries}
        moveUnknown={planner.options.moveUnknown}
        onMoveUnknown={moveUnknown => setOptions({ ...planner.options, moveUnknown })}
        onEdit={id => openRule(id, id === OTHER_RULE ? 'folder' : 'name')} onClose={closeRule} onChange={changeRule}
        onAddTypes={addTypes} onChooseFolder={chooseRuleFolder} onAdd={addRule} onDelete={askDelete}
        onDiscard={discardRules} onSave={saveRules}
      />
    );
  } else if (view === 'settings') {
    page = <SettingsView notice={notice} status={statusLine} />;
  } else {
    page = (
      <TidyView
        notice={notice} status={statusLine} locked={loading} serviceDown={serviceDown}
        planner={planner} rules={rules}
        choices={choices} initial={firstChoice(choices, recentList)} recent={recentChoices(recentList, known)}
        canDrop={canDrop} computer={thisComputer(platform)} mac={mac}
        undoRun={undoRun} onUndo={handleUndo}
        onLook={lookAt} onChooseAnother={chooseFolderHere} onClearRecent={clearRecent}
        onLookAgain={handleScan} onStop={stopLook} onReview={handleReview} onOptions={setOptions} onEditRule={editRule}
        log={log} onClearLog={() => setLog([])} onSaveReceipt={handleExportLog}
      />
    );
  }
  const toDelete = drafts.find(d => d.id === deleting);
  // What the plan dialog says the filters are: the typed ones, and the rules left out.
  const planFilters = [describeFilters(planner.options.filters), leftOutLine(planner.options.leftOut, rules)]
    .filter(Boolean).join(' ');

  return (
    <ErrorBoundary>
      {/* The container of section 10: a narrow window and a zoomed one get the same layout */}
      <div className="shell">
        <div className="app">
          <AppNav view={view} onChoose={chooseView} mac={mac} />
          <div className="column">
            {/* tabIndex: F6 moves the focus to the page itself, so the arrow keys scroll it */}
            <main id="app-page" tabIndex={-1} className="scroll">
              <div className="page">{page}</div>
            </main>
            <PromiseStrip strip={stripFor(view, serviceDown, undoRun)} onUndo={() => chooseView('history')} />
          </div>
        </div>
        {/* The one status region of section 9, and the alert of an error notice. They stay on the
            page whatever the view, and only their words change, so a new view does not read them
            out again. An error that is gone takes its words with it. The key is the log line's, so
            a new line with the words of the last one, such as "Rules saved.", is read out too. */}
        <p role="status" className="sr-only"><span key={log.at(-1)?.id ?? 0}>{status.spoken}</span></p>
        <p role="alert" className="sr-only">{serviceDown || shown !== null || planner.failure !== null ? alertWords : ''}</p>
        {/* A modal dialog covers the whole window, and everything behind it is inert */}
        {plan && (
          <PlanDialog
            key={plan.plan_id}
            plan={plan} recursive={planChoice?.recursive ?? planner.options.recursive} filterText={planFilters}
            computer={thisComputer(platform)} mac={mac}
            onApprove={() => handleApprove(plan)} onCancel={closePlan}
            // Rules is behind the dialog, so the plan closes first. Rules then takes the focus.
            onEditRule={rule => { closePlan(); editRule(rule); }}
            onAddRule={() => { closePlan(); chooseView('rules'); addRule(); }}
          />
        )}
        {toDelete && (
          <ConfirmDialog
            title={`Delete the ${savedName(toDelete)} rule?`}
            text={deleteText(toDelete, drafts, rules, planner.options.moveUnknown, folder)}
            icon={Trash2} cancel="Cancel" onCancel={() => setDeleting(null)}
            actions={[{ label: 'Delete rule', look: 'delete', onClick: () => deleteRule(toDelete) }]}
          />
        )}
        {leavingFor && dirty && (
          <ConfirmDialog
            title="Leave without saving?" text={unsavedLine(changedRules)} cancel="Keep editing" onCancel={() => setLeavingFor(null)}
            actions={[
              { label: 'Discard changes', onClick: () => leaveRules(leavingFor, false) },
              { label: 'Save rules', look: 'main', onClick: () => leaveRules(leavingFor, true) },
            ]}
          />
        )}
      </div>
    </ErrorBoundary>
  );
}
