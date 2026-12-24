import { useState, useEffect, useCallback, useRef } from 'react';
import { Snowflake, FolderKanban, Copy, Settings } from 'lucide-react';
import type { ScanStats, FilterParams, ActivityEntry, CategoryData, ConfigResponse, Plan, DuplicateReport as DupReportType, UndoRun, LeftAlone } from './types';
import * as api from './api/client';
import { describeFilters, effectiveFilters } from './lib/filters';
import { countFiles, describeSkip } from './lib/plan';
import ThemeToggle from './components/ThemeToggle';
import SourcePicker from './components/SourcePicker';
import FileTypeGrid from './components/FileTypeGrid';
import CategoryManager from './components/CategoryManager';
import FilterPanel from './components/FilterPanel';
import ActionBar from './components/ActionBar';
import ProgressBar from './components/ProgressBar';
import ActivityLog from './components/ActivityLog';
import StatsPanel from './components/StatsPanel';
import DuplicateReport from './components/DuplicateReport';
import PlanDialog from './components/PlanDialog';
import ErrorBoundary from './components/ErrorBoundary';

type Tab = 'organize' | 'duplicates' | 'settings';

const LOG_LIMIT = 500;
const DETAIL_LIMIT = 100;
const RETRY_MS = 2000;

let logId = 0;

const LEFT_ALONE_LABELS: Record<string, string> = {
  project: 'projects', app: 'app folders', link: 'links', system: 'system folders',
  hidden: 'hidden items', unfinished: 'unfinished downloads', 'cloud-only': 'cloud-only files',
  unreadable: 'could not be read', special: 'special files',
  'unknown type': 'files of a type in no category',
};

function toCategories(cfg: ConfigResponse): CategoryData[] {
  return cfg.categories.map(name => ({
    name,
    extensions: (cfg.config[name] as string[]) || [],
    destination: (cfg.config[`${name}_location`] as string) || '',
  }));
}

export default function App() {
  const [dark, setDark] = useState(true);
  const [tab, setTab] = useState<Tab>('organize');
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
  const [loading, setLoading] = useState(false);
  const [undoRun, setUndoRun] = useState<UndoRun | null>(null);
  const [log, setLog] = useState<ActivityEntry[]>([]);
  const [dupReport, setDupReport] = useState<DupReportType | null>(null);
  const [plan, setPlan] = useState<Plan | null>(null);
  // Set when the plan closes, by Move, Cancel or Escape, and when no plan could be made.
  // See the effect that reads it.
  const refocusReview = useRef(false);

  const addLogs = useCallback((messages: string[], level: ActivityEntry['level'] = 'info') => {
    if (messages.length === 0) return;
    const time = new Date().toLocaleTimeString('en-US', { hour12: false });
    const entries = messages.map(message => ({ id: ++logId, time, message, level }));
    setLog(prev => [...prev, ...entries].slice(-LOG_LIMIT));
  }, []);
  const addLog = useCallback((message: string, level: ActivityEntry['level'] = 'info') => {
    addLogs([message], level);
  }, [addLogs]);

  // One summary line, then up to 20 projects and apps kept whole, and folders that could not be
  // read. Hidden, linked and system folders are only counted: a home folder has dozens of them.
  const logLeftAlone = useCallback((left: LeftAlone) => {
    if (left.total === 0) return;
    const parts = Object.entries(left.counts).map(([reason, n]) => `${LEFT_ALONE_LABELS[reason] || reason}: ${n}`);
    addLog(`Left alone. ${parts.join(', ')}`, 'info');
    const folders = left.items.filter(i => i.kind === 'folder');
    addLogs(folders.filter(i => i.reason === 'project' || i.reason === 'app').slice(0, 20)
      .map(i => `  Kept whole: ${i.path} (${i.reason}${i.detail ? `: ${i.detail}` : ''})`), 'info');
    addLogs(folders.filter(i => i.reason === 'unreadable').slice(0, 20)
      .map(i => `  Could not read ${i.path}: ${i.detail}`), 'warning');
  }, [addLog, addLogs]);

  const configReady = savedCategories !== null;
  const dirty = configReady && JSON.stringify(categories) !== JSON.stringify(savedCategories);
  const { filters: activeFilters, problem } = effectiveFilters(filters, extensions, selectedExts);

  // Ask the backend what Undo would do. It remembers across reloads and restarts.
  const refreshUndo = useCallback(async () => {
    try {
      let status = await api.getUndoStatus();
      while (status.busy) {  // a run is still going, for example after a page reload
        await new Promise(resolve => setTimeout(resolve, 1000));
        status = await api.getUndoStatus();
      }
      setUndoRun(status.run);
    } catch {
      setUndoRun(null);
    }
  }, []);

  // Scan results belong to one folder and one subfolder setting. Drop them when either changes,
  // and after files moved. The inputs are locked while a request runs, so no answer can arrive late.
  const clearResults = () => {
    setExtensions([]);
    setSelectedExts(new Set());
    setStats(null);
    setDupReport(null);
  };
  const changeFolder = (f: string) => { setFolder(f); clearResults(); };
  const changeRecursive = (v: boolean) => { setRecursive(v); clearResults(); };

  // Load the settings, and keep trying until the backend answers. Undo state comes with them.
  useEffect(() => {
    let stopped = false;
    let timer: number | undefined;
    const load = async (firstTry: boolean) => {
      try {
        const cats = toCategories(await api.getConfig());
        if (stopped) return;
        setCategories(cats);
        setSavedCategories(cats);
        if (!firstTry) addLog('Connected', 'success');
      } catch (e: any) {
        if (stopped) return;
        if (firstTry) addLog(`Cannot reach the backend yet (${e.message}). Trying again...`, 'warning');
        timer = window.setTimeout(() => load(false), RETRY_MS);
        return;
      }
      // Separate from the settings: if this failed, a retry would load them over the user's edits.
      api.getRecentFolders().then(r => { if (!stopped) setRecentFolders(r.folders); }).catch(() => {});
      refreshUndo();
    };
    load(true);
    return () => { stopped = true; window.clearTimeout(timer); };
  }, [addLog, refreshUndo]);

  useEffect(() => {
    document.documentElement.className = dark ? '' : 'light';
  }, [dark]);

  // The page behind an open dialog cannot take focus, and neither can a locked button.
  // So focus goes back to Review plan only once the dialog is gone and nothing is running.
  useEffect(() => {
    if (!plan && !loading && refocusReview.current) {
      refocusReview.current = false;
      document.getElementById('review-plan')?.focus();
    }
  }, [plan, loading]);

  const handleScan = async () => {
    if (!folder) { addLog('Select a folder first', 'warning'); return; }
    setLoading(true);
    setProgress(0.1);
    try {
      addLog(`Scanning ${folder}...`);
      const result = await api.scanFolder(folder, recursive);
      setExtensions(result.extensions);
      setSelectedExts(new Set(result.extensions));
      setStats(result.stats);
      setProgress(1);
      logLeftAlone(result.left_alone);
      addLog(`Found ${result.stats.total_files} files, ${result.extensions.length} extensions`, 'success');
      const recent = await api.getRecentFolders();
      setRecentFolders(recent.folders);
    } catch (e: any) {
      addLog(e.message, 'danger');
    }
    setLoading(false);
  };

  const saveCategories = async () => {
    const cats = toCategories(await api.updateConfig(categories));
    setCategories(cats);
    setSavedCategories(cats);
    addLog('Settings saved', 'success');
  };

  // Ask for a plan and show it. Nothing moves here.
  const handleReview = async () => {
    if (!folder) { addLog('Select a folder first', 'warning'); return; }
    setLoading(true);
    setProgress(0.1);
    try {
      addLog(`Making a plan for ${folder}...`);
      // The plan must use the categories on screen. If saving fails, there is no plan.
      if (dirty) await saveCategories();
      const next = await api.makePlan(folder, recursive, activeFilters, dupStrategy, recursive ? moveUnknown : null);
      setProgress(1);
      logLeftAlone(next.left_alone);
      addLog(`Plan ready: ${countFiles(next.total)} to move, ${next.skipped.length} to leave`);
      setPlan(next);
    } catch (e: any) {
      addLog(e.message, 'danger');
      // The button lost the focus when the page locked, and no dialog opens to take it.
      refocusReview.current = true;
    }
    setLoading(false);
  };

  const closePlan = () => {
    refocusReview.current = true;
    setPlan(null);
  };

  // Carry out the plan on screen, by its id
  const handleApprove = async (approved: Plan) => {
    setPlan(null);
    refocusReview.current = true;
    setLoading(true);
    setProgress(0.3);
    try {
      addLog(`Moving ${countFiles(approved.total)}...`);
      const result = await api.runPlan(approved.plan_id);
      setProgress(1);
      // The plan's own rows come first. The rest are files that changed after it was made.
      const late = result.skipped.slice(approved.skipped.length);
      const details = [
        ...late.map(s => `  Left: ${s.source}: ${describeSkip(s)}`),
        ...result.errors.map(e => `  Error: ${e.file}: ${e.error}`),
      ];
      addLogs(details.slice(0, DETAIL_LIMIT), 'danger');
      if (details.length > DETAIL_LIMIT) addLog(`  ... and ${details.length - DETAIL_LIMIT} more`, 'danger');
      addLog(
        `Moved ${countFiles(result.total_moved)}, left ${result.skipped.length}, failed ${result.errors.length}`,
        details.length > 0 ? 'warning' : 'success',
      );
      if (result.total_moved > 0) clearResults();
    } catch (e: any) {
      addLog(e.message, 'danger');
    }
    await refreshUndo();
    setLoading(false);
  };

  const handleUndo = async () => {
    if (!undoRun) return;
    setLoading(true);
    try {
      addLog('Undoing last organization...', 'info');
      const result = await api.undoOrganize(undoRun.id);
      const details = [
        ...result.errors.map(e => `  ${e}`),
        ...result.conflicts.map(c => `  A newer file is at ${c.original_path}. Kept both. The old one is ${c.restored_as}`),
      ];
      addLogs(details.slice(0, DETAIL_LIMIT), 'warning');
      if (details.length > DETAIL_LIMIT) addLog(`  ... and ${details.length - DETAIL_LIMIT} more`, 'warning');
      addLog(`Undo: ${result.success} restored, ${result.failed} failed`, result.failed > 0 ? 'warning' : 'success');
      if (result.success > 0) clearResults();
    } catch (e: any) {
      addLog(e.message, 'danger');
    }
    await refreshUndo();
    setLoading(false);
  };

  const handleDetectDuplicates = async () => {
    if (!folder) { addLog('Select a folder first', 'warning'); return; }
    setLoading(true);
    setProgress(0.1);
    try {
      addLog('Scanning for duplicates...', 'info');
      const result = await api.detectDuplicates(folder, recursive);
      setProgress(1);
      setDupReport(result);
      logLeftAlone(result.left_alone);
      addLog(`Found ${result.summary.name_dupe_groups} name groups, ${result.summary.content_dupe_groups} content groups`, 'success');
      setTab('duplicates');
    } catch (e: any) {
      addLog(e.message, 'danger');
    }
    setLoading(false);
  };

  const handleExportLog = async () => {
    let savePath: string | null = null;
    if (window.electronAPI?.openSaveDialog) {
      savePath = await window.electronAPI.openSaveDialog('frostsweep_log.csv', [
        { name: 'CSV', extensions: ['csv'] },
      ]);
    } else {
      savePath = prompt('Enter save path for log export:', 'frostsweep_log.csv');
    }
    if (!savePath) return;
    try {
      const result = await api.exportLog(savePath);
      addLog(`Log exported to ${result.saved}`, 'success');
    } catch (e: any) {
      addLog(`Export failed: ${e.message}`, 'danger');
    }
  };

  const handleSaveConfig = async () => {
    setLoading(true);
    try {
      await saveCategories();
    } catch (e: any) {
      addLog(e.message, 'danger');
    }
    setLoading(false);
  };

  const lastEntry = log.at(-1);
  const categoryManager = (
    <CategoryManager
      categories={categories} onUpdate={setCategories} onSave={handleSaveConfig}
      onDiscard={() => setCategories(savedCategories ?? [])} ready={configReady} dirty={dirty}
    />
  );

  const TABS: { id: Tab; label: string; icon: React.ReactNode }[] = [
    { id: 'organize', label: 'Organize', icon: <FolderKanban size={18} /> },
    { id: 'duplicates', label: 'Duplicates', icon: <Copy size={18} /> },
    { id: 'settings', label: 'Settings', icon: <Settings size={18} /> },
  ];

  return (
    <ErrorBoundary>
      <div className="flex h-screen overflow-hidden">
        {/* Sidebar */}
        <aside className="w-[200px] flex-shrink-0 flex flex-col py-4 px-3" style={{ background: 'var(--bg-card)', borderRight: '1px solid var(--border)' }}>
          <div className="flex items-center gap-2 px-2 mb-6">
            <Snowflake size={24} style={{ color: 'var(--accent)' }} />
            <span className="text-lg font-bold" style={{ color: 'var(--text)' }}>FrostSweep</span>
          </div>
          <nav aria-label="Main navigation" className="flex flex-col gap-1 flex-1">
            {TABS.map(t => (
              <button
                key={t.id}
                onClick={() => setTab(t.id)}
                aria-current={tab === t.id ? 'page' : undefined}
                className="flex items-center gap-2.5 px-3 py-2 rounded-lg text-sm transition-colors text-left"
                style={{
                  background: tab === t.id ? 'var(--accent)' : 'transparent',
                  color: tab === t.id ? '#fff' : 'var(--text-muted)',
                }}
              >
                {t.icon} {t.label}
              </button>
            ))}
          </nav>
          <div className="mt-auto pt-4">
            <ThemeToggle dark={dark} onToggle={() => setDark(!dark)} />
          </div>
        </aside>

        {/* Main Content */}
        <main className="flex-1 overflow-y-auto p-6 space-y-5">
          {plan && (
            <PlanDialog
              key={plan.plan_id}
              plan={plan} recursive={recursive} filterText={describeFilters(activeFilters)}
              onApprove={() => handleApprove(plan)} onCancel={closePlan}
            />
          )}

          {/* Everything a request depends on is locked while it runs */}
          <fieldset disabled={loading} className="space-y-5 min-w-0">
          <SourcePicker folder={folder} recentFolders={recentFolders} onFolderChange={changeFolder} />
          {/* The log is often below the fold, so the latest line is repeated here */}
          <p role="status" className="text-xs break-all" style={{ color: 'var(--text-muted)' }}>
            {configReady ? lastEntry?.message : 'Connecting to the backend. Categories appear when it answers.'}
          </p>

          {tab === 'organize' && (
            <>
              <ActionBar
                onScan={handleScan} onReview={handleReview}
                problem={problem}
                onUndo={handleUndo} onDetectDuplicates={handleDetectDuplicates}
                undoRun={undoRun} recursive={recursive} onRecursiveChange={changeRecursive}
                moveUnknown={moveUnknown} onMoveUnknownChange={setMoveUnknown}
                dupStrategy={dupStrategy} onDupStrategyChange={setDupStrategy}
                loading={loading || !configReady}
              />
              <FilterPanel filters={filters} onChange={setFilters} />
              {loading && <ProgressBar value={progress} />}
              {stats && <StatsPanel stats={stats} />}
              <FileTypeGrid
                extensions={extensions}
                selected={selectedExts}
                onToggle={ext => {
                  const next = new Set(selectedExts);
                  next.has(ext) ? next.delete(ext) : next.add(ext);
                  setSelectedExts(next);
                }}
                onSelectAll={() => setSelectedExts(new Set(extensions))}
                onDeselectAll={() => setSelectedExts(new Set())}
              />
              {categoryManager}
            </>
          )}

          {tab === 'duplicates' && (
            <>
              <div className="flex items-center gap-2 flex-wrap">
                <button onClick={handleDetectDuplicates} disabled={loading} className="btn-danger flex items-center gap-1.5">
                  <Copy size={15} /> Scan for Duplicates
                </button>
                <label className="flex items-center gap-1.5 text-xs cursor-pointer" style={{ color: 'var(--text-muted)' }}>
                  <input type="checkbox" checked={recursive} onChange={e => changeRecursive(e.target.checked)} className="accent-sky-500" />
                  Include Subdirectories
                </label>
                {loading && <span className="text-xs" style={{ color: 'var(--text-muted)' }}>Scanning...</span>}
              </div>
              <DuplicateReport report={dupReport} />
            </>
          )}

          {tab === 'settings' && (
            categoryManager
          )}
          </fieldset>
          <ActivityLog entries={log} onClear={() => setLog([])} onExport={tab === 'organize' ? handleExportLog : undefined} />
        </main>
      </div>
    </ErrorBoundary>
  );
}
