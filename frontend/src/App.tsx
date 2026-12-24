import { useState, useEffect, useCallback, useRef, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import type { ScanStats, FilterParams, ActivityEntry, CategoryData, ConfigResponse, Plan, DuplicateReport as DupReportType, UndoRun, LeftAlone } from './types';
import * as api from './api/client';
import { describeFilters, effectiveFilters } from './lib/filters';
import { countFiles, countFileTypes, formatCount, plural, receiptName } from './lib/format';
import { leftAloneCounts, planCounts, planTitle, reasonsLine } from './lib/plan';
import {
  describeError, describeNotDone, notMoved, notMovedProblem, notPutBackProblem, serviceProblem, undoNotDone,
  type Doing, type ErrorContext, type Problem,
} from './lib/errors';
import {
  shortcutActions, statusFor, stripFor, thisComputer, windowTitle, type Busy, type LogLine, type View,
} from './lib/shell';
import { currentPlatform } from './lib/theme';
import { focusNextRegion, useShortcuts } from './hooks/useShortcuts';
import AppNav from './components/AppNav';
import PromiseStrip from './components/PromiseStrip';
import PlanDialog from './components/PlanDialog';
import Notice from './components/Notice';
import ErrorBoundary from './components/ErrorBoundary';
import TidyView from './views/TidyView';
import HistoryView from './views/HistoryView';
import DuplicatesView from './views/DuplicatesView';
import RulesView from './views/RulesView';
import SettingsView from './views/SettingsView';

const LOG_LIMIT = 500;
const DETAIL_LIMIT = 100;
const RETRY_MS = 2000;
const SERVICE_PROBLEM = serviceProblem();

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
  const [folder, setFolder] = useState('');
  const [recentFolders, setRecentFolders] = useState<string[]>([]);
  const [extensions, setExtensions] = useState<string[]>([]);
  const [selectedExts, setSelectedExts] = useState<Set<string>>(new Set());
  const [stats, setStats] = useState<ScanStats | null>(null);
  const [categories, setCategories] = useState<CategoryData[]>([]);
  const [savedCategories, setSavedCategories] = useState<CategoryData[] | null>(null); // null = not loaded yet
  const [filters, setFilters] = useState<FilterParams>({});
  const [recursive, setRecursive] = useState(false);
  const [moveUnknown, setMoveUnknown] = useState(false);
  const [dupStrategy, setDupStrategy] = useState('Rename');
  const [progress, setProgress] = useState(0);
  // What the file service is doing for the page. Everything a request depends on is locked meanwhile.
  const [busy, setBusy] = useState<Busy | null>(null);
  const loading = busy !== null;
  const [undoRun, setUndoRun] = useState<UndoRun | null>(null);
  const [undoKnown, setUndoKnown] = useState(false);  // the file service has said what Undo would do
  const [log, setLog] = useState<LogLine[]>([]);
  const [dupReport, setDupReport] = useState<DupReportType | null>(null);
  const [plan, setPlan] = useState<Plan | null>(null);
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
  // See the effect that reads it.
  const refocusReview = useRef(false);
  // Where the focus was when the page locked, which drops it. See the same effect.
  const lockedFrom = useRef<{ view: View; el: HTMLElement | null; back: boolean } | null>(null);
  // Set when the person chooses a view, so its heading takes the focus. A view that opens for any
  // other reason leaves the focus where it is.
  const focusHeading = useRef(false);

  const addLogs = useCallback((messages: string[], level: ActivityEntry['level'], where: View | null) => {
    if (messages.length === 0) return;
    const time = new Date().toLocaleTimeString('en-US', { hour12: false });
    const entries = messages.map(message => ({ id: ++logId, time, message, level, view: where }));
    setLog(prev => [...prev, ...entries].slice(-LOG_LIMIT));
  }, []);
  const addLog = useCallback((message: string, level: ActivityEntry['level'], where: View | null) => {
    addLogs([message], level, where);
  }, [addLogs]);

  // Every request tells whether the file service answered it.
  useEffect(() => api.onAnswer(answered => setServiceDown(!answered)), []);

  // A problem shows as a notice at the top of the view where it happened, and its words go to the
  // log. An error is also read out once, by the alert. The technical text goes to the console only
  // (section 6.1 of the design).
  const report = useCallback((err: unknown, ctx: ErrorContext, where: View | null, runId?: string) => {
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
    } else {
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
  const logLeftAlone = useCallback((left: LeftAlone, where: View) => {
    if (left.total === 0) return;
    addLog(`Left alone: ${reasonsLine(leftAloneCounts(left))}.`, 'info', where);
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
  const dirty = configReady && JSON.stringify(categories) !== JSON.stringify(savedCategories);
  const { filters: activeFilters, problem } = effectiveFilters(filters, extensions, selectedExts);

  // Ask the file service what Undo would do. It remembers across reloads and restarts.
  const refreshUndo = useCallback(async () => {
    try {
      let status = await api.getUndoStatus();
      while (status.busy) {  // a run is still going, for example after a page reload
        await new Promise(resolve => setTimeout(resolve, 1000));
        status = await api.getUndoStatus();
      }
      setUndoRun(status.run);
      setUndoKnown(true);
    } catch {
      setUndoRun(null);
    }
  }, []);

  // The title says where the person is and what FrostSweep is doing (section 4.5 of the design).
  // The desktop app shows it on the window and its taskbar button.
  useEffect(() => {
    document.title = windowTitle(view, folder, busy);
  }, [view, folder, busy]);

  const chooseView = (next: View) => {
    if (next === view) { focusPageHeading(); return; }
    focusHeading.current = true;
    setView(next);
  };
  useEffect(() => {
    if (!focusHeading.current) return;
    focusHeading.current = false;
    focusPageHeading();
  }, [view]);

  // Scan results belong to one folder and one subfolder setting. Drop them when either changes,
  // and after files moved. The inputs are locked while a request runs, so no answer can arrive late.
  const clearResults = () => {
    setExtensions([]);
    setSelectedExts(new Set());
    setStats(null);
    setDupReport(null);
  };
  const changeFolder = (f: string) => {
    setFolder(f);
    clearResults();
    // A problem with the old folder is no longer true. Whether the file service answers is kept apart.
    setShown(null);
  };
  const changeRecursive = (v: boolean) => { setRecursive(v); clearResults(); };

  // The system's folder picker in the desktop app. A browser has none, so there the path is typed.
  // The page shows the new folder before this returns, so the focus can go to what it enables.
  const chooseFolder = async (): Promise<boolean> => {
    const picked = window.electronAPI?.openFolderDialog
      ? await window.electronAPI.openFolderDialog()
      : prompt('Type the full path of the folder to tidy:');
    if (picked) flushSync(() => changeFolder(picked));
    return Boolean(picked);
  };
  // The button that chose the folder may be gone, so the focus goes on to what comes next in the
  // view: Choose folder on Tidy, Look for copies on Duplicates, else the heading.
  const chooseFolderHere = () => {
    const id = view === 'tidy' ? 'choose-folder' : view === 'duplicates' ? 'look-for-copies' : null;
    chooseFolder().then(picked => {
      if (!picked) return;
      const next = id ? document.getElementById(id) : null;
      if (usable(next)) next.focus(); else focusPageHeading();
    });
  };

  // Load the settings, and keep trying until the file service answers. Undo state comes with them.
  useEffect(() => {
    let stopped = false;
    let timer: number | undefined;
    const load = async (firstTry: boolean) => {
      try {
        const cats = toCategories(await api.getConfig());
        if (stopped) return;
        setCategories(cats);
        setSavedCategories(cats);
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
      // Separate from the settings: if this failed, a retry would load them over the user's edits.
      api.getRecentFolders().then(r => { if (!stopped) setRecentFolders(r.folders); }).catch(() => {});
      refreshUndo();
    };
    load(true);
    return () => { stopped = true; window.clearTimeout(timer); };
  }, [addLog, refreshUndo, report]);

  // The page behind an open dialog cannot take focus, and neither can a locked control. So once the
  // dialog is gone and nothing is running, the focus goes where section 8.2 puts it: to Review the
  // plan after the plan closes and after looking through, else back where it was. Only if the page
  // dropped it, though: a person who went on to another control or view keeps their place.
  useEffect(() => {
    if (plan || loading) return;
    const review = refocusReview.current;
    const from = lockedFrom.current;
    refocusReview.current = false;
    lockedFrom.current = null;
    if ((!review && !from) || (from && from.view !== view)) return;
    const active = document.activeElement;
    if ((active && active !== document.body) || document.querySelector('dialog[open]')) return;
    const byId = (id: string) => document.getElementById(id);
    const target = [
      review ? byId('review-plan') : null,
      from?.back ? from.el : null,
      // The control is gone, such as the notice's button, or it moved or put back files.
      view === 'tidy' ? byId('review-plan') : null,
      view === 'tidy' ? byId('look-through') : null,
      view === 'duplicates' ? byId('look-for-copies') : null,
    ].find(usable);
    if (target) target.focus(); else focusPageHeading();
  }, [plan, loading, view]);

  const handleScan = async () => {
    if (!folder) { addLog('Choose a folder first.', 'warning', 'tidy'); return; }
    clearProblem();
    lock({ doing: 'look', folder });
    setProgress(0.1);
    try {
      addLog(`Looking through ${folder}…`, 'info', 'tidy');
      const result = await api.scanFolder(folder, recursive);
      setExtensions(result.extensions);
      setSelectedExts(new Set(result.extensions));
      setStats(result.stats);
      setProgress(1);
      logLeftAlone(result.left_alone, 'tidy');
      addLog(`Found ${countFiles(result.stats.total_files)} of ${countFileTypes(result.extensions.length)}.`, 'success', 'tidy');
      // When looking through finishes, focus moves to Review the plan (section 8.2)
      refocusReview.current = true;
      const recent = await api.getRecentFolders();
      setRecentFolders(recent.folders);
    } catch (e) {
      report(e, { doing: 'look', folder }, 'tidy');
    }
    setBusy(null);
  };

  const saveCategories = async (where: View) => {
    const cats = toCategories(await api.updateConfig(categories));
    setCategories(cats);
    setSavedCategories(cats);
    addLog('Rules saved.', 'success', where);
  };

  // Ask for a plan and show it. Nothing moves here.
  const handleReview = async () => {
    if (!folder) { addLog('Choose a folder first.', 'warning', 'tidy'); return; }
    clearProblem();
    lock({ doing: 'plan', folder });
    setProgress(0.1);
    try {
      addLog(`Making a plan for ${folder}…`, 'info', 'tidy');
      // The plan must use the categories on screen. If saving fails, there is no plan.
      if (dirty) await saveCategories('tidy');
      const next = await api.makePlan(folder, recursive, activeFilters, dupStrategy, recursive ? moveUnknown : null);
      setProgress(1);
      logLeftAlone(next.left_alone, 'tidy');
      addLog(`Plan ready. ${planTitle(planCounts(next))}`, 'info', 'tidy');
      setPlan(next);
    } catch (e) {
      report(e, { doing: 'plan', folder }, 'tidy');
    }
    setBusy(null);
  };

  const closePlan = () => {
    refocusReview.current = true;
    setPlan(null);
  };

  // Carry out the plan on screen, by its id. Only the plan dialog's Move calls this.
  const handleApprove = async (approved: Plan) => {
    const counts = planCounts(approved);
    setPlan(null);
    refocusReview.current = true;
    clearProblem();
    lock({ doing: 'move', count: counts.move });
    setProgress(0.3);
    try {
      addLog(`Moving ${countFiles(counts.move)}…`, 'info', 'tidy');
      const result = await api.runPlan(approved.plan_id);
      setProgress(1);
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
      if (result.total_moved > 0) clearResults();
    } catch (e) {
      report(e, { doing: 'move', folder: approved.folder }, 'tidy');
    }
    await refreshUndo();
    setBusy(null);
  };

  // Put back the files of this run, from Tidy, from History or from the notice of an earlier try.
  // What goes wrong shows in the view it was pressed in. The file service refuses, and moves
  // nothing, if the run is no longer the latest one that can be undone.
  const undo = async (run: UndoRun) => {
    const where = view;
    clearProblem();
    lock({ doing: 'undo', count: run.count });
    try {
      addLog(`Putting back ${countFiles(run.count)}…`, 'info', where);
      const result = await api.undoOrganize(run.id);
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
      if (result.success > 0) clearResults();
    } catch (e) {
      report(e, { doing: 'undo', folder: run.folder }, where, run.id);
    }
    await refreshUndo();
    setBusy(null);
  };
  // The Undo buttons of Tidy and History: the latest run that can be undone.
  const handleUndo = () => { if (undoRun) undo(undoRun); };

  const handleDetectDuplicates = async () => {
    if (!folder) { addLog('Choose a folder first.', 'warning', 'duplicates'); return; }
    clearProblem();
    lock({ doing: 'copies', folder });
    setProgress(0.1);
    try {
      addLog(`Looking for copies in ${folder}…`, 'info', 'duplicates');
      const result = await api.detectDuplicates(folder, recursive);
      setProgress(1);
      setDupReport(result);
      logLeftAlone(result.left_alone, 'duplicates');
      const { content_dupe_groups: copies, name_dupe_groups: names } = result.summary;
      addLog(`Found ${plural(copies, 'set', 'sets')} of exact copies and ${plural(names, 'set', 'sets')} of files with the same name.`, 'success', 'duplicates');
    } catch (e) {
      report(e, { doing: 'copies', folder }, 'duplicates');
    }
    setBusy(null);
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

  const handleSaveConfig = async () => {
    clearProblem();
    lock({ doing: 'save-rules' });
    try {
      await saveCategories('rules');
    } catch (e) {
      report(e, { doing: 'save-rules' }, 'rules');
    }
    setBusy(null);
  };

  // The keys of section 8.1 that have something to do yet. Each works only where its button does,
  // and only while that button can be pressed. None of them moves or puts back files.
  useShortcuts(shortcutActions(
    { view, locked: loading, ready: configReady, folder, canReview: problem === null },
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
      // A plan runs once, so trying a move again starts from a new plan, which needs approval.
      const again: Partial<Record<Doing, () => void>> = {
        look: handleScan, plan: handleReview, move: handleReview,
        copies: handleDetectDuplicates, 'save-rules': handleSaveConfig, receipt: handleExportLog,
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
        notice={notice} status={statusLine} locked={loading} folder={folder}
        recursive={recursive} onRecursiveChange={changeRecursive} onChooseFolder={chooseFolderHere}
        onFind={handleDetectDuplicates} report={dupReport}
      />
    );
  } else if (view === 'rules') {
    page = (
      <RulesView
        notice={notice} status={statusLine} locked={loading} ready={configReady} dirty={dirty}
        rules={categories} onRulesChange={setCategories} onSave={handleSaveConfig}
        onDiscard={() => setCategories(savedCategories ?? [])}
      />
    );
  } else if (view === 'settings') {
    page = <SettingsView notice={notice} status={statusLine} />;
  } else {
    page = (
      <TidyView
        notice={notice} status={statusLine} locked={loading} ready={configReady}
        folder={folder} recentFolders={recentFolders} onFolderChange={changeFolder} onChooseFolder={chooseFolder}
        onLook={handleScan} onReview={handleReview} filterProblem={problem}
        undoRun={undoRun} onUndo={handleUndo}
        recursive={recursive} onRecursiveChange={changeRecursive}
        moveUnknown={moveUnknown} onMoveUnknownChange={setMoveUnknown}
        dupStrategy={dupStrategy} onDupStrategyChange={setDupStrategy}
        filters={filters} onFiltersChange={setFilters} progress={progress} stats={stats}
        extensions={extensions} selected={selectedExts} onSelectedChange={setSelectedExts}
        log={log} onClearLog={() => setLog([])} onSaveReceipt={handleExportLog}
      />
    );
  }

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
            out again. An error that is gone takes its words with it. */}
        <p role="status" className="sr-only">{status.spoken}</p>
        <p role="alert" className="sr-only">{serviceDown || shown !== null ? alertWords : ''}</p>
        {/* A modal dialog covers the whole window, and everything behind it is inert */}
        {plan && (
          <PlanDialog
            key={plan.plan_id}
            plan={plan} recursive={recursive} filterText={describeFilters(activeFilters)}
            onApprove={() => handleApprove(plan)} onCancel={closePlan}
          />
        )}
      </div>
    </ErrorBoundary>
  );
}
