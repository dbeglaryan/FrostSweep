import { useState, useEffect, useCallback, useRef, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { Trash2 } from 'lucide-react';
import type { CategoryData, ConfigResponse, HistoryFile, HistoryRun, Plan, RuleWarning, UndoRun, LeftAlone } from './types';
import * as api from './api/client';
import { describeFilters, leftOutLine, OTHER_RULE, type TidyOptions } from './lib/filters';
import { notShown, reportWords } from './lib/copies';
import { formatWhen, plural, receiptName } from './lib/format';
import { fileKey, HISTORY_FIELD, putBackWords, receiptOfRecord, undoRunOf } from './lib/history';
import { categoryLabel, planCounts } from './lib/plan';
import {
  addRecent, firstChoice, readRecent, recentChoices, saveRecent, welcomeChoices, type KnownFolders,
} from './lib/folders';
import { clearedWords, shownVersion, versionMismatch, type AppInfo } from './lib/about';
import type { Choice } from './lib/planQueue';
import {
  baseName, describeError, describeNotDone, planStopped, restartProblem, ruleFieldProblems,
  type Doing, type ErrorContext, type Problem, type RestartState,
} from './lib/errors';
import {
  addDraft, afterReading, changedDrafts, commitTyped, deleteText, draftsOf, fileNotices, firstProblem, isEmptyDraft,
  isUnreadable, newNotices, prepareSave, readMoveUnknown, readWords, renamedLeftOut, savedName, savedRulesText, saveMoveUnknown,
  sendRules, toCategories, unsavedLine,
  type FileNotice, type FileState, type ProblemMap, type RuleDraft, type RuleField, type RuleProblems,
} from './lib/rules';
import {
  changedFolder, doneShare, lookedLine, readRunMark, readUndoMark, receiptFromRecord, receiptOf, saveRunMark, saveUndoMark,
  stopJob, undoAsked, undoEnded, undoFromRecord, undoIdOf, undoRefused, undoReport, undoStarted,
  type LastRun, type Phase, type Receipt, type UndoReport, type UndoState,
} from './lib/run';
import {
  menuActions, NAV_FIELD, shortcutActions, statusFor, stripFor, thisComputer, windowTitle, type Busy, type Said, type View,
} from './lib/shell';
import { lookingThrough } from './lib/summary';
import { currentPlatform } from './lib/theme';
import { useHistory } from './hooks/useHistory';
import { useJob } from './hooks/useJob';
import { usePlan } from './hooks/usePlan';
import { focusNextRegion, useShortcuts } from './hooks/useShortcuts';
import AppNav from './components/AppNav';
import PromiseStrip from './components/PromiseStrip';
import PlanDialog, { type Saved } from './components/PlanDialog';
import UndoDialog from './components/UndoDialog';
import Notice from './components/Notice';
import AboutDialog from './components/AboutDialog';
import ShortcutsDialog from './components/ShortcutsDialog';
import ServiceNotice from './components/ServiceNotice';
import ConfirmDialog from './components/ConfirmDialog';
import type { CopiesFound } from './components/duplicates/CopiesReport';
import { ADD_RULE_ID, ruleEditId, ruleFieldId } from './components/rules/ids';
import TidyView from './views/TidyView';
import HistoryView from './views/HistoryView';
import DuplicatesView from './views/DuplicatesView';
import RulesView from './views/RulesView';
import SettingsView, { type SettingsRow } from './views/SettingsView';

const RETRY_MS = 2000;
const NO_RULES: CategoryData[] = [];

let sayId = 0;

const wait = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

/** The problem on screen and what was being done when it happened. */
interface ShownProblem {
  problem: Problem;
  doing: Doing;
  // The view it shows in, which is where it happened, so its button does what that view does.
  // null shows it in every view, as for rules that could not load.
  view: View | null;
}

/** The plan dialog once Move was pressed. Before that, there is only its plan. */
interface RunState {
  phase: Phase;
  files: number | null;     // how many files are to move
  problem: Problem | null;  // why Move did not start
  receipt: Receipt | null;
  undoId: string | null;    // the run that puts back what this one moved
  record: HistoryRun | null;  // the run as the history has it, for a receipt that was opened again
}

/** A problem as it is read out. */
const spokenWords = ({ title, text }: Pick<Problem, 'title' | 'text'>) => `${title} ${text}`;
/** What is said of a file service that does not run. The first is as report() says it. */
const SERVICE_WORDS = ([null, 'failed', 'moving'] as const).map(state => spokenWords(restartProblem(state)));

/** The button of a notice that asks the file service for the rules once more. */
const READ_AGAIN_ID = 'read-rules-again';

/** What the record says of this run now: from `latest` when that is the one, else from the history. */
async function recordOf(id: string | undefined, latest: UndoRun | null): Promise<UndoRun | null | undefined> {
  if (id === undefined || latest?.id === id) return latest;
  try {
    return undoRunOf((await api.getRun(id)).run);
  } catch {
    return undefined;
  }
}

/** Every view starts with its heading. */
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
  // The settings file, when something was wrong with it: what the page did about it, and the
  // notices that were on Rules when the person left it, so Tidy does not show them any more.
  const [fileState, setFileState] = useState<FileState>('');
  const [seenFile, setSeenFile] = useState<string[]>([]);
  // The saved rules, while the page asks whether they may take the place of changes. `saving`: a save
  // found them, so the changes can also be saved over them.
  const [readable, setReadable] = useState<{ cfg: ConfigResponse; saving: boolean } | null>(null);
  // Set while the file service does not run: a new one reads the settings file anew, and can find
  // something else in it.
  const readBack = useRef(false);
  const rulesCount = useRef(0);  // goes up with every reply that has the rules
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
  // The view on screen now, for an answer that comes after the person went on to another view.
  const viewNow = useRef(view);
  useEffect(() => { viewNow.current = view; });
  // What the file service is doing for the page. Everything a request depends on is locked meanwhile.
  const [busy, setBusy] = useState<Busy | null>(null);
  const loading = busy !== null;
  const [undoRun, setUndoRun] = useState<UndoRun | null>(null);
  // What the page last said, for the status region.
  const [said, setSaid] = useState<Said>();
  // The report of copies, with the folder it is about.
  const [copies, setCopies] = useState<CopiesFound | null>(null);
  // The plan dialog's plan, and the choice it was made for.
  const [plan, setPlan] = useState<Plan | null>(null);
  const [planChoice, setPlanChoice] = useState<Choice | null>(null);
  const [run, setRun] = useState<RunState | null>(null);
  // The receipt of the latest run of this window, for See what moved. It says more than the record of
  // the run, such as what stayed and why.
  const [lastReceipt, setLastReceipt] = useState<{ id: string; receipt: Receipt } | null>(null);
  const [undoing, setUndoing] = useState<UndoState | null>(null);
  const puttingBack = useRef(false);  // files go back for this page
  const planOpen = plan !== null || run !== null;
  const dialogOpen = planOpen || undoing !== null;
  // The dialogs that are not about files. The page behind them goes on with what it does.
  const [panel, setPanel] = useState<'about' | 'shortcuts' | 'clear-history' | null>(null);
  // What the page knows of the run that can be undone, for the last-run card, History and the strip.
  const itsReceipt = undoRun && lastReceipt?.id === undoRun.id ? lastReceipt.receipt : null;
  const lastRun: LastRun | null = undoRun && { receipt: itsReceipt, moved: undoRun.moved ?? null, back: undoRun.back ?? 0 };
  // History: what is in its field, why a file did not go back, and when the field takes the focus.
  const [historyQuery, setHistoryQuery] = useState('');
  const [historyNotes, setHistoryNotes] = useState<ReadonlyMap<string, string>>(new Map());
  const [findFocus, setFindFocus] = useState(0);
  // Settings: what came of the button of each row.
  const [settingsNotes, setSettingsNotes] = useState<Partial<Record<SettingsRow, string>>>({});
  const running = useRef(false);    // files move for this page, so nothing else may start
  const stopAsked = useRef(false);  // Stop was pressed for this run
  const [shown, setShown] = useState<ShownProblem | null>(null);
  // Whether the latest request found the file service not running. Every view says so until a
  // request gets an answer again.
  const [serviceDown, setServiceDown] = useState(false);
  // What came of "Restart file service", while it is down.
  const [restart, setRestart] = useState<RestartState | null>(null);
  const restarting = useRef(false);
  // The versions, for About and Settings. A browser has no app, so there only the service has one.
  const [info, setInfo] = useState<AppInfo>({ app: null, service: null, system: null });
  // Which of the things said has the words of the latest notice. The status line leaves it out even
  // after the notice is gone: the problem was said once, when it happened.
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
  const lockedFrom = useRef<{ view: View; el: HTMLElement | null } | null>(null);
  // Set when the person chooses a view, so its heading takes the focus. A view that opens for any
  // other reason leaves the focus where it is.
  const focusHeading = useRef(false);
  // The control of Rules that takes the focus next, by its id, or '' for the heading: a field that
  // opened, or what is left once a field or a rule is gone.
  const focusRules = useRef<string | null>(null);

  // quiet: another region reads these words, so the status region leaves them out (see statusFor).
  // It does not take away what was said a moment ago about no view, which may not have been read yet: a
  // file service that is back brings news of the rules and a new look, which ends right after.
  const say = useCallback((message: string, where: View | null, quiet = false) => {
    const next = { id: ++sayId, message, view: where, quiet };
    setSaid(prev => (quiet && prev && prev.view === null ? prev : next));
  }, []);

  // Every request tells whether the file service answered it.
  useEffect(() => api.onAnswer(answered => {
    setServiceDown(!answered);
    if (answered) setRestart(null);
  }), []);
  // With nothing asked, the desktop app says when it stops, so the page never waits with an old plan.
  useEffect(() => window.electronAPI?.onServiceStopped?.(() => setServiceDown(true)), []);
  // Its notice shows by itself then, so it is read out here. A request that found it so sets the same
  // words, which are read once. Any other error keeps its words when the file service answers again.
  useEffect(() => {
    if (!serviceDown) return;
    setAlertWords(SERVICE_WORDS[0]);
    return () => setAlertWords(prev => (SERVICE_WORDS.includes(prev) ? '' : prev));
  }, [serviceDown]);

  // A problem shows as a notice at the top of the view where it happened, and its words are
  // read out once: those of an error by the alert. The technical text goes to the console only. A folder that cannot be looked through says so in the summary's
  // place instead (inPlace), from the plan's own record of it.
  const report = useCallback((
    err: unknown, ctx: ErrorContext, where: View | null, { inPlace = false }: { inPlace?: boolean } = {},
  ) => {
    const problem = describeError(err, ctx);
    const danger = problem.tone === 'danger';
    console.warn(`FrostSweep: ${problem.title}`, problem.detail);
    say(spokenWords(problem), where);
    setNoticeLine({ id: sayId, danger });
    if (danger) setAlertWords(spokenWords(problem));
    if (problem.kind === 'service') {
      // Without the file service no view works, so its notice shows in every view until it answers.
      setServiceDown(true);
      setShown(null);
    } else if (!inPlace) {
      setShown({ problem, doing: ctx.doing, view: where });
    }
  }, [say]);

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
    };
    setBusy(next);
  };

  // The plan and the report of copies name the folders that could not be read. Why goes to the console.
  const noteUnreadable = (left: LeftAlone) => {
    left.items.filter(i => i.reason === 'unreadable')
      .forEach(i => console.warn(`FrostSweep could not read ${i.path}:`, i.detail));
  };

  const configReady = savedCategories !== null;
  const changedRules = changedDrafts(drafts, savedCategories ?? NO_RULES);
  const dirty = configReady && changedRules.length > 0;
  const unreadable = isUnreadable(ruleWarnings);
  // The rules on the page may not be the saved ones, so nothing is written before those are read
  const unsure = unreadable || fileState === 'apart';
  // Not `deleting` itself: a rule that is no longer on the page asks nothing
  const toDelete = drafts.find(d => d.id === deleting);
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

  // The plan for the folder on screen came. Only the end of a look is said, as the options can make
  // a new plan with every change. On Tidy the summary reads the result out, so the status
  // region does not say it again.
  const planCame = (next: Plan, choice: Choice, mode: 'look' | 'update') => {
    if (mode === 'look') {
      noteUnreadable(next.left_alone);
      say(`Looked through ${choice.folder}.`, 'tidy', view === 'tidy');
      remember(choice.folder);
      // When looking through finishes, the focus goes to Review the plan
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
    paused: loading || view !== 'tidy' || serviceDown || dialogOpen,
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

  // Settings says how many runs are kept
  const history = useHistory({
    shown: (view === 'history' || view === 'settings') && !serviceDown, query: view === 'history' ? historyQuery : '',
  });
  const refreshHistory = history.refresh;
  // Its notice shows on History only, and is read out there.
  const historyProblem = view === 'history' ? history.problem : null;
  useEffect(() => {
    if (!historyProblem) return;
    const words = spokenWords(historyProblem);
    setAlertWords(words);
    return () => setAlertWords(prev => (prev === words ? '' : prev));
  }, [historyProblem]);

  // How far the file service is with what the page waits for.
  const job = useJob(busy?.doing === 'move' ? 'organize' : busy?.doing === 'undo' ? 'undo'
    : busy?.doing === 'copies' ? 'duplicates' : lookingNow && planner.busy ? 'preview' : null);
  const jobNow = useRef(job);
  useEffect(() => { jobNow.current = job; });

  // Ask the file service what Undo would do. It remembers across reloads and restarts. undefined
  // means that it could not say.
  const refreshUndo = useCallback(async (): Promise<UndoRun | null | undefined> => {
    try {
      let status = await api.getUndoStatus();
      while (status.busy) {  // a run is still going, for example after a page reload
        await wait(500);
        status = await api.getUndoStatus();
      }
      setUndoRun(status.run);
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
      return undefined;
    }
  }, [report]);

  // The title says where the person is and what FrostSweep is doing. The desktop app shows it on the
  // window and its taskbar button.
  const title = windowTitle(view, folder,
    run?.receipt ? { doing: run.receipt.stopped ? 'stopped' : 'done', count: run.receipt.moved }
      : busy?.doing === 'move' || busy?.doing === 'undo' ? { ...busy, file: job?.current, total: job?.total ?? undefined }
        : busy ?? (lookingNow && folder ? { doing: 'look', folder } : null));
  useEffect(() => { document.title = title; }, [title]);

  // While files move or go back, the taskbar button shows how far they are.
  const share = busy?.doing === 'move' || busy?.doing === 'undo' ? doneShare(job) : null;
  const barShown = useRef(false);
  useEffect(() => {
    if (share === null && !barShown.current) return;
    barShown.current = share !== null;
    window.electronAPI?.setProgress?.(share)?.catch(() => {});
  }, [share]);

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
    setFindFocus(0);
    setSettingsNotes({});
    if (view === 'rules') setSeenFile(ruleWarnings.map(w => w.detail));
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
    // The field of History can have it already, after Ctrl+F
    if (document.activeElement?.id !== HISTORY_FIELD) focusPageHeading();
  }, [view]);

  // History, with the focus in "Where did it go?", and what was typed in the top bar.
  const openFind = (query = '') => {
    if (query.trim()) setHistoryQuery(query);
    // Its heading has the focus until the field is there, and keeps it when there are no runs yet
    if (view !== 'history') chooseView('history');
    setFindFocus(n => n + 1);
  };
  // Ctrl+F: the field of the top bar, or that of History when it is open or the window is narrow.
  const findFile = () => {
    const field = document.getElementById(NAV_FIELD);
    if (view === 'history' || !field?.checkVisibility()) { openFind(); return; }
    field.focus();
  };

  // Rules, with this rule open and the focus in its folder. Without a rule, or when it is no longer
  // there, the heading takes the focus.
  const editRule = (rule: string | null) => {
    chooseView('rules');
    if (rule !== null && drafts.some(d => d.id === rule)) openRule(rule, 'folder');
  };

  // Choosing a folder looks through it at once. Looking through reads only. A problem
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
        readBack.current = false;
        const about = fileNotices(cfg.warnings ?? []).map(spokenWords);
        if (!firstTry) {
          about.unshift('Connected to the file service.');
          setShown(prev => (prev?.doing === 'connect' ? null : prev));
        }
        if (about.length > 0) say(about.join(' '), null);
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
      // Files can be on their way already, when the page was loaded again meanwhile.
      const found = await api.getJob().catch(() => null);
      if (stopped) return;
      const moving = found?.kind === 'organize';
      if (moving) {
        running.current = true;
        setRun({ phase: 'moving', files: found.total, problem: null, receipt: null, undoId: null, record: null });
        setBusy({ doing: 'move', count: found.total });
      } else if (found?.kind === 'undo') {
        const mark = readUndoMark();
        puttingBack.current = true;
        setUndoing({ phase: 'back', run: mark && { ...mark, started: '', count: found.total ?? 0 }, files: found.total, problem: null, report: null, changed: false });
        setBusy({ doing: 'undo', count: found.total });
      } else {
        // A run can have ended while no page was there to take its bar off the taskbar button
        window.electronAPI?.setProgress?.(null)?.catch(() => {});
        // Nobody waits for a report of copies any more, and it would keep the next job waiting
        if (found?.kind === 'duplicates' && found.id) api.cancelJob(found.id).catch(() => {});
      }
      // This waits until the files have moved or gone back.
      const latest = await refreshUndo();
      if (stopped) return;
      // If the latest run can be undone, Tidy opens on it, with its folder tidied.
      // How many files are left is not known any more: the folder can have changed since.
      if (latest) startTidied(latest.folder, { when: formatWhen(latest.started), left: latest.not_reached ? null : 0 });
      if (moving) {
        const mark = readRunMark();
        const receipt = latest === undefined ? null
          : receiptFromRecord(latest, mark, found.total, stopAsked.current || jobNow.current?.cancelled === true);
        const undoId = receipt && undoIdOf(receipt, mark, latest);
        saveRunMark(null);
        running.current = false;
        setRun(receipt && { phase: receipt.stopped ? 'stopped' : 'done', files: null, problem: null, receipt, undoId, record: null });
        setBusy(null);
      } else if (found?.kind === 'undo') {
        // Read now: React works the change out later, when the mark is gone
        const mark = readUndoMark();
        // It can be an older run than the latest one that can be undone
        const came = undoFromRecord(mark, latest === undefined ? latest : await recordOf(mark?.id, latest));
        setUndoing(prev => prev && undoEnded(prev, came));
        saveUndoMark(null);
        puttingBack.current = false;
        setBusy(null);
      }
    };
    load(true);
    return () => { stopped = true; window.clearTimeout(timer); };
  }, [say, refreshUndo, report, startTidied]);

  // The app and its system, once. The page never sends anything for it.
  useEffect(() => {
    let stopped = false;
    const system = navigator.userAgent;
    (window.electronAPI?.getAppInfo?.() ?? Promise.resolve(null)).then(
      found => { if (!stopped) setInfo(prev => ({ ...prev, app: found?.version ?? null, system: found?.system ?? system })); },
      e => console.warn('FrostSweep could not read its version:', e));
    return () => { stopped = true; };
  }, []);

  // Each time the file service is there, also after a restart: which version it is. A new one holds no
  // plan, so the plan is made again.
  const { planUsed } = planner;
  const plansGone = useRef(planUsed);
  useEffect(() => { plansGone.current = planUsed; });
  useEffect(() => {
    if (serviceDown) return () => plansGone.current();
    let stopped = false;
    api.getServiceVersion().then(service => { if (!stopped) setInfo(prev => ({ ...prev, service })); }, () => {});
    return () => { stopped = true; setInfo(prev => ({ ...prev, service: null })); };
  }, [serviceDown]);

  // While the file service does not answer, ask it now and then. Its answer brings every view back.
  useEffect(() => {
    if (!serviceDown) return;
    // Any reply is an answer. One that hangs gives none, and this request ends by itself.
    const answered = () => api.getJob().then(() => true, e => e instanceof api.ApiError && e.status > 0);
    const timer = window.setInterval(() => { answered().then(yes => { if (yes) refreshUndo(); }); }, RETRY_MS);
    return () => window.clearInterval(timer);
  }, [serviceDown, refreshUndo]);

  // Starts the file service again. The desktop app does it only when the old one has stopped, or is
  // silent and moves no files. The page then finds everything again by itself.
  const restartService = async () => {
    if (restarting.current || !window.electronAPI?.restartService) return;
    restarting.current = true;
    setRestart('busy');
    setAlertWords('');
    say('Restarting the file service.', null);
    let answer: Awaited<ReturnType<typeof window.electronAPI.restartService>> = 'failed';
    try {
      answer = await window.electronAPI.restartService();
    } catch (e) {
      console.warn('FrostSweep could not restart the file service:', e);
    }
    restarting.current = false;
    if (answer === 'failed' || answer === 'moving') {
      setRestart(answer);
      setAlertWords(spokenWords(restartProblem(answer)));
      return;
    }
    const found = await refreshUndo();
    setRestart(null);
    if (found !== undefined) say('The file service is running again.', null);
    // The button went with its notice
    lockedFrom.current = { view: viewNow.current, el: null };
    setFocusTick(t => t + 1);
  };

  // Downloads and Desktop for Welcome. The desktop app says where they are; the page never asks
  // for any other path.
  useEffect(() => {
    const ask = window.electronAPI?.getKnownFolders;
    if (!ask) return;
    let stopped = false;
    ask().then(k => { if (!stopped) setKnown(k); }, () => {});
    return () => { stopped = true; };
  }, []);

  // A folder dropped on the window is looked through, as one chosen is. Only the
  // desktop app can tell where a dropped folder is, so only it takes drops. Taking them also stops
  // the window from opening the dropped file in place of the page.
  const canDrop = typeof window.electronAPI?.getPathForFile === 'function';
  const onDropFolder = useRef<(path: string) => void>(() => {});
  useEffect(() => {
    onDropFolder.current = (path: string) => {
      if (loading || dialogOpen || panel !== null || serviceDown) return;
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
  // dialog is gone and nothing is running, the focus goes to where the person reads on: to Review the
  // plan after the plan closes and after looking through, to the last-run heading after files moved,
  // else back where it was. Only if the page dropped it, though: a person who went on to another
  // control or view keeps their place.
  useEffect(() => {
    if (dialogOpen || panel !== null || loading) return;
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
      from?.el,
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
  }, [dialogOpen, panel, loading, view, focusTick]);

  // What had the focus can go when the file service stops, as Stop does with the look. Then the button
  // that starts it again takes it.
  useEffect(() => {
    if (!serviceDown || document.querySelector('dialog[open]')) return;
    const active = document.activeElement;
    if (!active || active === document.body || !usable(active)) document.getElementById('restart-service')?.focus();
  }, [serviceDown, view, dialogOpen]);

  // Look through the folder on screen again (F5). It reads only.
  const handleScan = async () => {
    if (!folder) return;
    clearProblem();
    planner.lookAgain();
    focusLook.current = 'start';
    setFocusTick(t => t + 1);
  };

  // Stop goes back to what was on screen before the look. The card with Stop is gone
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
    rulesCount.current += 1;
    planner.planUsed();
    setSavedCategories(cats);
    setRuleWarnings(cfg.warnings ?? []);
    setFileState('');
    return cats;
  };
  // The same, and what is on Rules goes: nothing there was changed, or the person gave the changes up.
  const showRules = (cfg: ConfigResponse) => {
    const cats = rulesCame(cfg);
    setDrafts(draftsOf(cats));
    setRuleProblems(new Map());
    setEditing(prev => (cats.some(c => c.name === prev) ? prev : null));
  };

  // The rules were read again. Changes that are kept keep their rules too, so only the warnings are new.
  const takeRules = (cfg: ConfigResponse, found: 'same' | 'replace' | 'keep') => {
    if (found === 'replace') showRules(cfg);
    else if (found === 'same') rulesCame(cfg);
    else {
      rulesCount.current += 1;
      planner.planUsed();
      setRuleWarnings(cfg.warnings ?? []);
      setFileState('');
    }
  };
  // The saved rules are others than those on the page, which has changes: the person decides.
  const askAbout = (cfg: ConfigResponse, saving = false) => {
    planner.planUsed();  // the file service sorts by the saved rules now
    setFileState('apart');
    setReadable({ cfg, saving });
  };
  const sayRead = (cfg: ConfigResponse, found: 'same' | 'replace' | 'keep', more = '') => {
    const { text, noticed } = readWords(ruleWarnings, cfg, found === 'replace');
    const words = [text, more].filter(Boolean).join(' ');
    if (!words) return;
    say(words, view === 'rules' && !noticed ? view : null);
    if (noticed) setNoticeLine({ id: sayId, danger: false });
  };
  // Shows what was read. `again` is the rule that was to be deleted before that: the question comes
  // once more, about the rule as it is saved, if there is one.
  const showRead = (cfg: ConfigResponse, found: 'same' | 'replace' | 'keep', again: string | null) => {
    clearProblem();
    takeRules(cfg, found);
    const there = again !== null && cfg.categories.includes(again);
    sayRead(cfg, found, again !== null && !there ? `There is no ${categoryLabel(again)} rule in your saved rules.` : '');
    if (there) setDeleting(again);
  };

  // Asks for the rules again. When their file could not be read, only this makes the file service read
  // it once more.
  const readRules = async (again: string | null = null) => {
    lock({ doing: 'load-rules' });
    try {
      const cfg = await api.getConfig();
      const found = afterReading(cfg, savedCategories ?? NO_RULES, dirty);
      if (found === 'ask') {
        askAbout(cfg);
      } else if (isUnreadable(cfg.warnings ?? [])) {
        takeRules(cfg, found);
        setFileState('tried');
        say(`The settings file still cannot be read.${dirty ? ' Your changes are still on screen.' : ''}`, view);
      } else {
        showRead(cfg, found, again);
      }
    } catch (e) {
      report(e, { doing: 'connect' }, view);
    }
    setBusy(null);
  };
  // The question about the saved rules, answered. What is on the page now has a button or a heading for
  // the focus.
  const answerReadable = (cfg: ConfigResponse | null) => {
    setReadable(null);
    lockedFrom.current = { view, el: document.getElementById(READ_AGAIN_ID) };
    setFocusTick(t => t + 1);
    if (!cfg) return;
    showRead(cfg, 'replace', null);
  };

  // The rules can change without this page: the program that held the settings file is done with it, or
  // the file service started again and read something else. So the page asks by itself when the person
  // comes back to the window or goes to Rules, and when the file service is back. It locks nothing, says
  // nothing when all is as it was, and leaves alone what the person is doing: changes, a new rule, a
  // question or a plan. Only for a file service that is back does it look at changes too, and then
  // it asks about them.
  const idle = configReady && !loading && !dialogOpen && !serviceDown && !toDelete && leavingFor === null && readable === null;
  const mayRead = idle && !dirty && !drafts.some(isEmptyDraft);
  const mayReadBack = idle && panel === null;
  const readQuietly = useRef<(why: 'view' | 'window' | 'back') => void>(() => {});
  const cameQuietly = useRef<(cfg: ConfigResponse, back: boolean) => void>(() => {});
  useEffect(() => {
    readQuietly.current = why => {
      const back = why === 'back';
      if (!(back ? mayReadBack : mayRead) || (why === 'view' && view !== 'rules' && !unsure)) return;
      const count = rulesCount.current;
      // A reply that comes after a save has the rules from before it
      api.getConfig().then(cfg => { if (count === rulesCount.current) cameQuietly.current(cfg, back); }, () => {});
    };
    cameQuietly.current = (cfg, back) => {
      if (!(back ? mayReadBack : mayRead)) {
        if (back) readBack.current = true;  // once the person is done with what opened meanwhile
        return;
      }
      const found = afterReading(cfg, savedCategories ?? NO_RULES, dirty);
      if (found === 'ask') { askAbout(cfg); return; }
      if (found === 'same' && JSON.stringify(cfg.warnings ?? []) === JSON.stringify(ruleWarnings)) return;
      const active = document.activeElement;
      if (active instanceof HTMLElement && active !== document.body) lockedFrom.current = { view, el: active };
      takeRules(cfg, found);
      setFocusTick(t => t + 1);
      sayRead(cfg, found);
    };
  });
  useEffect(() => { readQuietly.current('view'); }, [view, dirty]);
  useEffect(() => {
    const read = () => readQuietly.current('window');
    window.addEventListener('focus', read);
    return () => window.removeEventListener('focus', read);
  }, []);
  useEffect(() => {
    if (serviceDown) readBack.current = true;
    if (!mayReadBack || !readBack.current) return;
    readBack.current = false;
    readQuietly.current('back');
  }, [serviceDown, mayReadBack]);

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

  // The receipt of a run once more, from the last-run card or from History. Without that of this
  // window, as after a restart, it comes from the record of the run.
  const receiptOpener = useRef<HTMLElement | null>(null);
  const seeRun = async (id: string) => {
    clearProblem();
    receiptOpener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    try {
      const record = await api.getRun(id);
      const receipt = lastReceipt?.id === id ? lastReceipt.receipt : receiptOfRecord(record);
      setRun({ phase: receipt.stopped ? 'stopped' : 'done', files: null, problem: null, receipt, undoId: id, record: record.run });
    } catch (e) {
      report(e, { doing: 'history' }, view);
    }
  };

  // The plan of a folder where nothing moves names every item that stays.
  const seeWhy = () => {
    if (planner.plan && planner.shown) openPlan(planner.plan, planner.shown.choice);
  };

  // Closes the plan, or the receipt. After files moved, the focus goes to the last-run heading.
  const closePlan = () => {
    // The plan of a folder where nothing moves was opened by See why, so the focus goes back there
    if (!run && plan && planCounts(plan).move === 0) lockedFrom.current = { view, el: document.getElementById('see-why') };
    // A receipt that was opened again closes to the button that opened it
    if (run?.record) lockedFrom.current = { view, el: receiptOpener.current };
    else if (run?.receipt && run.receipt.moved !== 0) focusRun.current = true; else refocusReview.current = true;
    setPlan(null);
    setPlanChoice(null);
    setRun(null);
  };
  // The plan on screen cannot run any more. A new one is made as the dialog closes, and opens then.
  const reviewAgain = () => {
    closePlan();
    reviewNext.current = true;
  };

  // Carry out the plan on screen, by its id. Only the plan dialog's Move calls this. The dialog stays
  // open: it shows how far the run is, then its receipt, or why it did not start.
  const handleApprove = async (approved: Plan) => {
    if (running.current) return;
    running.current = true;
    stopAsked.current = false;
    const files = planCounts(approved).move;
    const choice = planChoice;
    const mark = { before: undoRun?.id ?? null, folder: approved.folder };
    clearProblem();
    saveRunMark(mark);
    setRun({ phase: 'moving', files, problem: null, receipt: null, undoId: null, record: null });
    setBusy({ doing: 'move', count: files });
    let receipt: Receipt | null = null;
    let failed: unknown = null;
    let latest: UndoRun | null | undefined;
    try {
      const result = await api.runPlan(approved.plan_id);
      latest = await refreshUndo();
      receipt = receiptOf(approved, result, latest && latest.id !== mark.before ? latest.started : new Date());
      receipt.missed.forEach(d => { if (d.cause === 'other') console.warn(`FrostSweep could not move ${d.path}:`, d.detail); });
    } catch (e) {
      failed = e;
      // The answer can get lost while the files move on. Then the record says what the run did.
      latest = await refreshUndo();
      if (e instanceof api.ApiError && e.status === 0 && latest && latest.id !== mark.before) {
        receipt = receiptFromRecord(latest, mark, files, stopAsked.current);
      }
    }
    const moved = receipt?.moved ?? 0;
    if (moved > 0) setCopies(null);
    // The file service holds no plan now. A folder whose files moved shows as tidied, with the
    // last-run card over it; otherwise its plan is made again once the dialog closes.
    if (moved > 0 && choice) {
      const left = receipt?.stopped ? receipt.left : 0;
      planner.markTidied(choice, { when: formatWhen(latest?.started ?? new Date()), left });
    }
    if (receipt) {
      const undoId = undoIdOf(receipt, mark, latest);
      if (undoId && receipt.groups) setLastReceipt({ id: undoId, receipt });
      if (moved === 0) planner.planUsed();
      setRun({ phase: receipt.stopped ? 'stopped' : 'done', files, problem: null, receipt, undoId, record: null });
    } else {
      const ctx: ErrorContext = { doing: 'move', folder: approved.folder };
      const problem = describeError(failed, ctx);
      // A busy file service keeps the plan, so Move can be pressed again. Anything else uses it up.
      if (problem.kind !== 'busy') planner.planUsed();
      if (problem.kind === 'service' || problem.kind === 'refused') {
        closePlan();
        report(failed, ctx, 'tidy');
      } else {
        console.warn(`FrostSweep: ${problem.title}`, problem.detail);
        setRun({ phase: problem.kind === 'busy' ? 'review' : 'out-of-date', files, problem, receipt: null, undoId: null, record: null });
      }
    }
    saveRunMark(null);
    running.current = false;
    setBusy(null);
  };

  // Stop ends the run after the file on its way, by the id of the job. The reply of the run then
  // brings the receipt. If Stop itself does not get through, it can be pressed again.
  const stopRun = async () => {
    stopAsked.current = true;
    setRun(prev => prev && { ...prev, phase: 'stopping' });
    try {
      await stopJob(api, 'organize', () => running.current, wait);
    } catch (e) {
      console.warn('FrostSweep could not stop:', e);
      setRun(prev => (prev?.phase === 'stopping' ? { ...prev, phase: 'moving' } : prev));
    }
  };

  // Undo all…, from Tidy, History, the strip or the receipt, asks first. Nothing else opens meanwhile.
  const askUndo = (asked: UndoRun | null) => {
    if (!asked || loading || serviceDown) return;
    clearProblem();
    reviewNext.current = false;
    setUndoing(undoAsked(asked));
  };

  // The dialog gives the focus back to what opened it. If that is gone, the page finds another place.
  const closeUndo = () => {
    lockedFrom.current = { view, el: null };
    setUndoing(null);
  };

  // Files went back, so what the page knew of the folder is no longer true.
  const lookAfterUndo = (path: string) => {
    planner.look(path);
    focusLook.current = 'start';
    setFocusTick(t => t + 1);
  };

  // Put back the files of this run. Only the Undo dialog's button calls this, and the dialog stays
  // open: it shows how far the files are, then what came of it, or why none went back.
  const undo = async (run: UndoRun) => {
    if (puttingBack.current) return;
    puttingBack.current = true;
    clearProblem();
    closePlan();  // the receipt it was asked from
    focusRun.current = false;
    refocusReview.current = false;
    saveUndoMark({ id: run.id, folder: run.folder });
    // An earlier press in this dialog can have put files back
    let state = undoStarted(undoing, run);
    setUndoing(state);
    setBusy({ doing: 'undo', count: run.count });
    let came: UndoReport | null = null;
    let failed: unknown = null;
    try {
      const result = await api.undoOrganize(run.id);
      came = undoReport(result, run.folder);
      came.notBack.forEach(d => { if (d.cause === 'other') console.warn('FrostSweep could not put a file back:', d.detail); });
      await refreshUndo();
    } catch (e) {
      failed = e;
      // The answer can get lost while the files go back. Then the record says what is left.
      const latest = await refreshUndo();
      const left = latest === undefined ? latest : await recordOf(run.id, latest);
      const went = left !== undefined && left?.count !== run.count;
      if (e instanceof api.ApiError && e.status === 0 && went) came = undoFromRecord(run, left);
    }
    refreshHistory();
    if (came?.changed) setCopies(null);
    if (came) {
      state = undoEnded(state, came);
      setUndoing(state);
    } else {
      const ctx: ErrorContext = { doing: 'undo', folder: run.folder };
      const problem = describeError(failed, ctx);
      if (problem.kind === 'service' || problem.kind === 'refused') {
        // The dialog can do nothing about these, and the notice on the page can
        closeUndo();
        // This waits until the file service answers. The view stays, as it shows the notice.
        const changed = changedFolder(state);
        if (changed) lookAfterUndo(changed);
        report(failed, ctx, view);
      } else {
        console.warn(`FrostSweep: ${problem.title}`, problem.detail);
        setUndoing(undoRefused(state, problem));
      }
    }
    saveUndoMark(null);
    puttingBack.current = false;
    setBusy(null);
  };

  // Put back one file, from History. It is safe, so it asks nothing, and the row then says where the
  // file is. Its focus stays on the row, as the button is gone.
  const putBackOne = async (file: HistoryFile, row: HTMLElement | null) => {
    if (puttingBack.current || loading || serviceDown) return;
    puttingBack.current = true;
    clearProblem();
    setHistoryNotes(new Map());
    lock({ doing: 'undo', count: 1 });
    lockedFrom.current = { view, el: row };
    try {
      const result = await api.undoOrganize(file.run_id, [file.item]);
      const [missed] = undoReport(result, '').notBack;
      if (missed) {
        console.warn('FrostSweep could not put a file back:', missed.detail);
        const words = describeNotDone({ ...missed, path: missed.name }, true);  // the row has its folder
        setHistoryNotes(new Map([[fileKey(file), words]]));
        say(words, 'history');
      } else {
        say(result.success > 0 ? putBackWords(file.name, result.conflicts[0]?.restored_as ?? null)
          : `${file.name} is back already, or no longer there.`, 'history');
      }
      if (result.success > 0) {
        // What the page knew of the folder and its copies is no longer true
        setCopies(null);
        planner.planUsed();
      }
    } catch (e) {
      report(e, { doing: 'undo' }, 'history');
    }
    refreshHistory();
    await refreshUndo();
    puttingBack.current = false;
    setBusy(null);
  };

  // Stop ends the Undo after the file on its way, as it does for a run. The files that are not back
  // yet stay in the record, so they can go back later.
  const stopUndo = async () => {
    setUndoing(prev => prev && { ...prev, phase: 'stopping' });
    try {
      await stopJob(api, 'undo', () => puttingBack.current, wait);
    } catch (e) {
      console.warn('FrostSweep could not stop:', e);
      setUndoing(prev => (prev?.phase === 'stopping' ? { ...prev, phase: 'back' } : prev));
    }
  };

  // Done, Cancel and Escape: if files went back with any press, the folder changed, so Tidy looks
  // through it again. Old numbers never show. Changes on Rules that are not saved keep that view
  // open, and Tidy looks when it is opened.
  const endUndo = () => {
    const changed = changedFolder(undoing);
    closeUndo();
    if (!changed) return;
    lookAfterUndo(changed);
    if (view !== 'tidy' && !(view === 'rules' && dirty)) goTo('tidy');
  };

  // Stop ends the look for copies. It has no report then, and nothing went wrong.
  const copiesStopped = useRef(false);
  const stopCopies = () => {
    copiesStopped.current = true;
    stopJob(api, 'duplicates', () => copiesStopped.current, wait).catch(e => console.warn('FrostSweep could not stop:', e));
  };
  // The button that started it is locked, so the focus goes to Stop, and back when it has ended.
  const lookingForCopies = busy?.doing === 'copies';
  useEffect(() => {
    const active = document.activeElement;
    if (lookingForCopies && (!usable(active) || active === document.body)) document.getElementById('stop-copies')?.focus();
  }, [lookingForCopies]);

  const handleDetectDuplicates = async () => {
    if (!folder || serviceDown) return;
    clearProblem();
    setCopies(null);
    lock({ doing: 'copies', folder });
    copiesStopped.current = false;
    // The page reads out its own words, so the status region says them only in another view.
    const quiet = () => viewNow.current === 'duplicates';
    try {
      say(`Looking for copies in ${folder}…`, 'duplicates', quiet());
      const result = await api.detectDuplicates(folder, copiesRecursive);
      setCopies({ report: result, folder, recursive: copiesRecursive });
      noteUnreadable(result.left_alone);
      say(reportWords(result, folder), 'duplicates', quiet());
    } catch (e) {
      if (copiesStopped.current && planStopped(e)) say('Stopped looking for copies.', 'duplicates');
      else report(e, { doing: 'copies', folder }, 'duplicates');
    }
    copiesStopped.current = false;
    setBusy(null);
  };

  // Shows a file in its folder. What went wrong is said beside the file.
  const showPath = async (path: string): Promise<'shown' | 'gone' | 'cannot'> => {
    try {
      return await window.electronAPI!.showInFolder(path);
    } catch (e) {
      console.warn('FrostSweep could not show a file in its folder:', e);
      return 'cannot';
    }
  };
  const showFile = async (path: string): Promise<string | null> => {
    const answer = await showPath(path);
    if (answer === 'shown') return null;
    const words = notShown(answer, path);
    say(words, 'duplicates');
    return words;
  };
  // The same for a file that stayed, in the receipt, and for a folder that files went to.
  const showStayed = async (path: string): Promise<string | null> => {
    const answer = await showPath(path);
    return answer === 'shown' ? null : answer === 'gone' ? `${baseName(path)} is no longer there.` : notShown(answer, path);
  };
  const openFolder = async (path: string): Promise<string | null> => {
    let answer: 'opened' | 'gone' | 'cannot' = 'cannot';
    try {
      answer = await window.electronAPI!.openPath(path);
    } catch (e) {
      console.warn('FrostSweep could not open a folder:', e);
    }
    return answer === 'opened' ? null : answer === 'gone' ? `${baseName(path)} is no longer there.`
      : `FrostSweep cannot open this folder. Open it yourself: ${path}`;
  };
  const copyPath = async (path: string): Promise<string> => {
    let words = 'The path is copied.';
    try {
      await navigator.clipboard.writeText(path);
      say(words, 'duplicates');
    } catch {
      words = `The path could not be copied. It is ${path}`;
      say(words, 'duplicates');
    }
    return words;
  };

  // Saves the moves of the run whose receipt is open, as a CSV file. null when no place was chosen.
  const saveReceipt = async (): Promise<Saved | null> => {
    const name = receiptName(new Date());
    const savePath = window.electronAPI?.openSaveDialog
      ? await window.electronAPI.openSaveDialog(name, [{ name: 'CSV', extensions: ['csv'] }])
      : prompt('Type the full path to save the receipt to:', name);
    if (!savePath) return null;
    try {
      const result = await api.exportLog(savePath, run?.undoId ?? undefined);
      return { words: `Saved the receipt to ${result.saved}.`, problem: null };
    } catch (e) {
      const problem = describeError(e, { doing: 'receipt' });
      console.warn(`FrostSweep: ${problem.title}`, problem.detail);
      return { words: `${problem.title} ${problem.text}`, problem };
    }
  };
  // A settings file that cannot be written has its notice at the top of Rules, and the button that was
  // pressed can be far below it. So the focus goes to Try again there, which brings it into sight.
  const reportNotSaved = (e: unknown, doing: 'save-rules' | 'delete-rule') => {
    report(e, { doing }, 'rules');
    if (e instanceof api.ApiError && e.code === 'settings_not_saved') focusInRules(READ_AGAIN_ID);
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

  // What was read before a change was written: only the warnings can be other than on the page.
  const readFirst = (cfg: ConfigResponse) => takeRules(cfg, 'keep');

  // Saves every rule on the page. What cannot be saved says so at its field and changes nothing.
  // 'again': after a save that was refused, so the saved rules are read first. 'over': the person knows
  // that these rules take the place of other saved ones.
  const saveRules = async (how: 'first' | 'again' | 'over' = 'first'): Promise<boolean> => {
    clearProblem();
    const ready = prepareSave(drafts);
    if (firstProblem(ready.drafts, ready.problems)) {
      showRuleProblems(ready.drafts, ready.problems);
      return false;
    }
    lock({ doing: 'save-rules' });
    let saved = false;
    try {
      const { sent, cfg } = await sendRules({
        first: how === 'again' || (how === 'first' && unsure), saved: savedCategories ?? NO_RULES, dirty: true,
        read: api.getConfig, write: () => api.updateConfig(ready.rules), onRead: readFirst,
      });
      if (!sent) {
        setBusy(null);
        askAbout(cfg, true);
        return false;
      }
      const cats = rulesCame(cfg);
      saved = true;
      const at = ready.drafts.findIndex(d => d.id === editing);
      setDrafts(draftsOf(cats));
      setEditing(null);
      setRuleProblems(new Map());
      const leftOut = renamedLeftOut(planner.options.leftOut, ready.drafts);
      if (leftOut.join() !== planner.options.leftOut.join()) planner.setOptions({ ...planner.options, leftOut });
      // Its notice is new on the page then, and may be out of sight
      say(['Rules saved.', ...newNotices(ruleWarnings, cfg.warnings ?? []).map(n => n.title)].join(' '), 'rules');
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
        reportNotSaved(e, 'save-rules');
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
  const notDeleted = useRef<string | null>(null);  // the saved name of the rule that could not be deleted, for Try again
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
      const name = rule.saved;
      const { sent, cfg } = await sendRules({
        first: unsure, saved: savedCategories ?? NO_RULES, dirty, read: api.getConfig, onRead: readFirst,
        write: () => (inAddress ? api.deleteRule(name) : api.updateConfig((savedCategories ?? NO_RULES).filter(r => r.name !== name))),
      });
      if (!sent) {
        // The question was about the rule on the page, and the saved one of that name can be another
        setBusy(null);
        if (dirty) askAbout(cfg); else showRead(cfg, 'replace', name);
        return;
      }
      rulesCame(cfg);
      setDrafts(prev => prev.filter(d => d.id !== rule.id));
      setEditing(null);
      setRuleProblems(prev => new Map(prev).set(rule.id, {}));
      say(`Deleted the ${categoryLabel(rule.saved)} rule.`, 'rules');
      focusInRules('');
    } catch (e) {
      notDeleted.current = rule.saved;
      reportNotSaved(e, 'delete-rule');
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

  // What came of a button of Settings, in its row. It goes when the button is pressed again, or with
  // the view.
  const noteSetting = (row: SettingsRow, words: string | undefined) => {
    if (words) say(words, 'settings');
    if (viewNow.current === 'settings') setSettingsNotes(prev => ({ ...prev, [row]: words }));
  };

  // Forgets every run, once the question is answered. It never touches a file.
  const clearHistory = async () => {
    setPanel(null);
    clearProblem();
    noteSetting('history', undefined);
    lock({ doing: 'clear-history' });
    lockedFrom.current = { view, el: document.getElementById('clear-history') };
    try {
      const { forgotten, kept } = await api.clearHistory();
      // With no run left the button is locked, so the focus goes to the heading
      if (kept === 0) lockedFrom.current = { view, el: null };
      setLastReceipt(null);
      setHistoryNotes(new Map());
      await refreshUndo();
      noteSetting('history', clearedWords(forgotten, kept));
    } catch (e) {
      report(e, { doing: 'clear-history' }, 'settings');
    }
    refreshHistory();
    setBusy(null);
  };

  const openSettingsFolder = async () => {
    noteSetting('folder', undefined);
    const opened = await window.electronAPI!.openSettingsFolder().catch(() => false);
    noteSetting('folder', opened ? 'The settings folder is open.' : 'FrostSweep could not open the settings folder.');
  };
  const reportProblem = async () => {
    noteSetting('report', undefined);
    const opened = await window.electronAPI!.openExternal('problems').catch(() => false);
    noteSetting('report', opened ? 'The project page is open in your browser.' : 'FrostSweep could not open your browser.');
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

  // The keys that have something to do. Each works only where its button does,
  // and only while that button can be pressed. None of them moves or puts back files.
  const keys = shortcutActions(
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
      find: findFile,
      review: handleReview,
      save: handleSaveConfig,
      focusRegion: focusNextRegion,
      showShortcuts: () => setPanel('shortcuts'),
    },
  );
  useShortcuts(keys, mac);

  // The items of the menu bar do what their keys do, and only while those can be pressed. The desktop
  // app greys out the others.
  const items = menuActions(keys, () => setPanel('about'), dialogOpen || panel !== null || toDelete !== undefined || leavingFor !== null || readable !== null);
  const menuNow = useRef(items);
  useEffect(() => { menuNow.current = items; });
  useEffect(() => window.electronAPI?.onMenu?.(command => {
    if (Object.hasOwn(menuNow.current, command)) menuNow.current[command]?.();
  }), []);
  // When the page fails, the words of the error take its place and nothing here hears the menu any
  // more. In front of the next effect, which has the last word when React runs both twice.
  useEffect(() => () => { window.electronAPI?.setMenu?.([])?.catch(() => {}); }, []);
  const enabled = Object.keys(items).join();
  useEffect(() => {
    window.electronAPI?.setMenu?.(enabled ? enabled.split(',') : [])?.catch(() => {});
  }, [enabled]);

  // The notice's button, for the actions this page can do yet. For the others the notice has no button. The focus then goes
  // where the request that the button starts puts it.
  const actionFor = (s: ShownProblem): (() => void) | null => {
    const id = s.problem.action?.id;
    if (id === 'choose-folder') return chooseFolderHere;
    if (id === 'review-again') return handleReview;
    if (id === 'try-again') {
      // The saved rules are read first, as the file service saves nothing before that if it could not read them
      if (s.problem.kind === 'settings') {
        return () => { if (s.doing === 'delete-rule') readRules(notDeleted.current); else saveRules('again'); };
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
        connect: configReady ? () => { readRules(); } : undefined,
        copies: handleDetectDuplicates, 'clear-history': () => setPanel('clear-history'), 'save-rules': () => { saveRules(); },
      };
      return again[s.doing] ?? null;
    }
    return null;
  };

  // Without the file service no view works, so its notice comes first, in every view.
  const here = !serviceDown && shown !== null && (shown.view === null || shown.view === view) ? shown : null;
  const shownProblem = here?.problem ?? null;
  // Files still move with another version, but what each side means by a reply can differ
  const otherVersion = view === 'tidy' && !serviceDown ? versionMismatch(info) : null;
  const noticeAction = here ? actionFor(here) : null;
  const otherWords = otherVersion && `${otherVersion.title} ${otherVersion.text}`;
  useEffect(() => { if (otherWords) say(otherWords, 'tidy'); }, [otherWords, say]);
  // About the settings file: on Rules, and on Tidy, where files are sorted by the rules. There it goes
  // once the person has seen it on Rules, unless the default rules are still in use.
  const aboutFile = serviceDown ? [] : view === 'rules' ? fileNotices(ruleWarnings, fileState)
    : view === 'tidy' ? fileNotices(ruleWarnings.filter(w => w.code === 'settings_unreadable' || !seenFile.includes(w.detail)), fileState) : [];
  const fileAction = ({ code }: FileNotice) => {
    // One Try again is enough: that of a save that was refused does the same
    if (code === 'settings_unreadable' || code === 'other_rules') return shownProblem?.kind === 'settings' ? null : (
      <button id={READ_AGAIN_ID} type="button" onClick={() => { readRules(); }} disabled={loading} className="fr-button">
        {code === 'other_rules' ? 'Show saved rules…' : 'Try again'}
      </button>
    );
    return view === 'rules' ? null : <button type="button" onClick={() => chooseView('rules')} className="fr-button">Open Rules</button>;
  };
  const notice = (
    <>
      {serviceDown && (
        <ServiceNotice state={restart} onRestart={window.electronAPI?.restartService ? () => { restartService(); } : null} />
      )}
      {otherVersion && <Notice tone={otherVersion.tone} title={otherVersion.title} text={otherVersion.text} />}
      {shownProblem && (
        <Notice tone={shownProblem.tone} title={shownProblem.title} text={shownProblem.text}>
          {noticeAction && shownProblem.action && (
            <button id={shownProblem.kind === 'settings' ? READ_AGAIN_ID : undefined} onClick={noticeAction} disabled={loading} className="fr-button">{shownProblem.action.label}</button>
          )}
        </Notice>
      )}
      {aboutFile.map(n => <Notice key={n.code} tone="warn" title={n.title} text={n.text}>{fileAction(n)}</Notice>)}
    </>
  );
  const status = statusFor({
    view, last: said, noticeLine,
    // Until the rules load, the line says the page is waiting, unless a notice already says why.
    connecting: !configReady && !serviceDown && shown?.doing !== 'connect',
  });
  // The words on screen, as plain text: the region below reads them out. On Rules they are the only
  // sign that the rules were saved. Every other view shows its results itself, so there the line only
  // says that the page waits.
  const statusLine = status.visible && (view === 'rules' || !configReady)
    ? <p className="fr-small fr-quiet wrap-anywhere">{status.visible}</p> : null;

  const rules = savedCategories ?? NO_RULES;
  const choices = welcomeChoices(known, recentList);
  let page: ReactNode;
  if (view === 'history') {
    page = (
      <HistoryView
        notice={notice} status={statusLine} computer={thisComputer(platform)} mac={mac} platform={platform}
        history={history} query={historyQuery} notes={historyNotes} focusField={findFocus}
        locked={loading || serviceDown} serviceDown={serviceDown}
        onQuery={setHistoryQuery} onUndo={r => askUndo(undoRunOf(r))} onReceipt={r => { seeRun(r.id); }}
        onPutBack={(file, row) => { putBackOne(file, row); }} onTryAgain={() => { clearProblem(); refreshHistory(); }}
        onShow={window.electronAPI?.showInFolder ? showStayed : null} onCopyPath={copyPath}
        onChooseFolder={() => { chooseView('tidy'); chooseFolder(); }}
      />
    );
  } else if (view === 'duplicates') {
    page = (
      <DuplicatesView
        notice={notice} status={statusLine} locked={loading || serviceDown} looking={lookingForCopies}
        count={lookingForCopies ? lookedLine(job) : null} onStop={stopCopies}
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
        onDiscard={discardRules} onSave={() => { saveRules(); }}
      />
    );
  } else if (view === 'settings') {
    page = (
      <SettingsView
        notice={notice} notes={settingsNotes} computer={thisComputer(platform)} version={shownVersion(info)}
        runs={history.runs?.length ?? null} locked={loading || serviceDown}
        onClearHistory={() => setPanel('clear-history')} onShortcuts={() => setPanel('shortcuts')} onAbout={() => setPanel('about')}
        onOpenFolder={window.electronAPI?.openSettingsFolder ? () => { openSettingsFolder(); } : null}
        onReport={window.electronAPI?.openExternal ? () => { reportProblem(); } : null}
      />
    );
  } else {
    page = (
      <TidyView
        notice={notice} status={statusLine} locked={loading} serviceDown={serviceDown}
        planner={planner} rules={rules}
        choices={choices} initial={firstChoice(choices, recentList)} recent={recentChoices(recentList, known)}
        canDrop={canDrop} computer={thisComputer(platform)} mac={mac}
        undoRun={undoRun} lastRun={lastRun} onUndo={() => askUndo(undoRun)} onSeeMoved={() => { if (undoRun) seeRun(undoRun.id); }}
        onLook={lookAt} onChooseAnother={chooseFolderHere} onClearRecent={clearRecent}
        onLookAgain={handleScan} onStop={stopLook} onReview={handleReview} onSeeWhy={seeWhy} onOptions={setOptions} onEditRule={editRule}
        looked={lookingNow ? lookedLine(job) : null}
      />
    );
  }
  // What the plan dialog says the filters are: the typed ones, and the rules left out.
  const planFilters = [describeFilters(planner.options.filters), leftOutLine(planner.options.leftOut, rules)]
    .filter(Boolean).join(' ');

  return (
    <>
      <div>
        <div className="fr-app">
          <AppNav view={view} onChoose={chooseView} onFind={openFind} mac={mac} />
          <div className="fr-work work">
            {/* tabIndex: F6 moves the focus to the page itself, so the arrow keys scroll it */}
            <main id="app-page" tabIndex={-1} className="fr-scroll">
              <div className="fr-page">{page}</div>
            </main>
            <PromiseStrip strip={stripFor(view, serviceDown, undoRun, lastRun?.moved ?? null)} locked={loading} onUndo={() => askUndo(undoRun)} />
          </div>
        </div>
        {/* The one status region, and the alert of an error notice. They stay on the
            page whatever the view, and only their words change, so a new view does not read them
            out again. An error that is gone takes its words with it. The key is new each
            time, so the same words twice in a row, such as "Rules saved.", are read out twice. */}
        <p role="status" className="sr-only"><span key={said?.id ?? 0}>{status.spoken}</span></p>
        <p role="alert" className="sr-only">{serviceDown || shown !== null || planner.failure !== null || historyProblem !== null ? alertWords : ''}</p>
        {/* A modal dialog covers the whole window, and everything behind it is inert */}
        {planOpen && (
          <PlanDialog
            key={plan?.plan_id ?? 'found'}
            plan={plan} recursive={planChoice?.recursive ?? planner.options.recursive} filterText={planFilters}
            // The desktop app stops the run too, when its window is closed
            phase={run?.phase === 'moving' && job?.cancelled ? 'stopping' : run?.phase}
            files={run?.files} problem={run?.problem} job={job} receipt={run?.receipt}
            canUndo={run?.record ? run.record.can_go_back > 0 : undoRun !== null && undoRun.id === run?.undoId}
            putBack={run?.record ? run.record.back : undoRun?.id === run?.undoId ? lastRun?.back : 0}
            computer={thisComputer(platform)} mac={mac} platform={platform}
            onApprove={() => plan && handleApprove(plan)} onCancel={closePlan}
            onReviewAgain={reviewAgain}
            // Rules is behind the dialog, so the plan closes first. Rules then takes the focus.
            onEditRule={rule => { closePlan(); editRule(rule); }}
            onAddRule={() => { closePlan(); chooseView('rules'); addRule(); }}
            onStop={stopRun} onUndoAll={() => askUndo(run?.record ? undoRunOf(run.record) : undoRun)} onSaveReceipt={saveReceipt}
            onShow={window.electronAPI?.showInFolder ? showStayed : null}
            onOpenFolder={window.electronAPI?.openPath ? openFolder : null} onCopyPath={copyPath}
          />
        )}
        {/* After the plan dialog, so it covers the receipt it was asked from */}
        {undoing && (
          <UndoDialog
            // The desktop app stops the Undo too, when its window is closed
            phase={undoing.phase === 'back' && job?.cancelled ? 'stopping' : undoing.phase}
            run={undoing.run} files={undoing.files} job={job} problem={undoing.problem} report={undoing.report} changed={changedFolder(undoing) !== null}
            more={undoing.report?.left ?? 0} platform={platform}
            onPutBack={() => {
              // Only ever the run the dialog is about. Any other run needs its own Undo.
              const next = undoing.run && undoing.phase !== 'ask' ? { ...undoing.run, count: undoing.report?.left ?? 0 } : undoing.run;
              if (next) undo(next);
            }}
            onCancel={endUndo} onStop={stopUndo} onDone={endUndo}
            onOpenHistory={() => {
              const changed = changedFolder(undoing);
              closeUndo();
              closePlan();
              if (changed) lookAfterUndo(changed);
              chooseView('history');
            }}
            onShow={window.electronAPI?.showInFolder ? showStayed : null} onCopyPath={copyPath}
          />
        )}
        {toDelete && (
          <ConfirmDialog
            title={`Delete the ${savedName(toDelete)} rule?`}
            text={deleteText(toDelete, drafts, rules, planner.options.moveUnknown, folder)}
            icon={Trash2} cancel="Keep the rule" onCancel={() => setDeleting(null)}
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
        {readable && (
          <ConfirmDialog
            title="Show your saved rules?" cancel="Keep editing" onCancel={() => answerReadable(null)}
            text={savedRulesText(unreadable, changedRules, readable.saving)}
            actions={[
              { label: 'Show saved rules', onClick: () => answerReadable(readable.cfg) },
              ...(readable.saving ? [{ label: 'Save these rules', onClick: () => { setReadable(null); saveRules('over'); } }] : []),
            ]}
          />
        )}
        {panel === 'clear-history' && (
          <ConfirmDialog
            title={`Clear the history of ${plural(history.runs?.length ?? 0, 'run', 'runs')}?`}
            text="You will no longer be able to put those files back or find where they went. Your files stay where they are now."
            icon={Trash2} cancel="Keep the history" onCancel={() => setPanel(null)}
            actions={[{ label: 'Clear history', look: 'delete', onClick: clearHistory }]}
          />
        )}
        {panel === 'shortcuts' && (
          <ShortcutsDialog mac={mac} menuBar={window.electronAPI !== undefined} onClose={() => setPanel(null)} />
        )}
        {panel === 'about' && (
          <AboutDialog
            info={info} computer={thisComputer(platform)} onClose={() => setPanel(null)}
            onSource={window.electronAPI?.openExternal ? () => window.electronAPI!.openExternal('source') : null}
          />
        )}
      </div>
    </>
  );
}
