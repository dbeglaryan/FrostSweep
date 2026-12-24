import type {
  ScanResult, Plan, OrganizeResult, UndoResult, UndoRun,
  DuplicateReport, ConfigResponse, FilterParams,
} from '../types';

// In the desktop app the backend listens on a random port that can change after a restart, so ask
// for it on each request. In a plain browser there is no bridge and the README port is used.
async function apiBase(): Promise<string> {
  if (!window.electronAPI) return 'http://127.0.0.1:19542';
  const port = await window.electronAPI.getApiPort();
  if (!port) throw new Error('The FrostSweep backend is not running');
  return `http://127.0.0.1:${port}`;
}

async function request<T>(path: string, opts?: RequestInit): Promise<T> {
  const res = await fetch(`${await apiBase()}${path}`, {
    headers: { 'Content-Type': 'application/json' },
    ...opts,
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.detail || `API error ${res.status}`);
  }
  return res.json();
}

export async function getConfig() {
  return request<ConfigResponse>('/api/config');
}

export async function updateConfig(categories: { name: string; extensions: string[]; destination: string }[]) {
  return request<ConfigResponse>('/api/config', {
    method: 'PUT',
    body: JSON.stringify({ categories }),
  });
}

export async function getRecentFolders() {
  return request<{ folders: string[] }>('/api/recent-folders');
}

export async function scanFolder(folder: string, recursive: boolean) {
  return request<ScanResult>('/api/scan', {
    method: 'POST',
    body: JSON.stringify({ folder, recursive }),
  });
}

/** Ask for a plan. Nothing moves until runPlan is called with its id. */
export async function makePlan(
  folder: string, recursive: boolean, filters: FilterParams, dup_strategy: string,
  move_unknown: boolean | null
) {
  return request<Plan>('/api/preview', {
    method: 'POST',
    body: JSON.stringify({ folder, recursive, filters, dup_strategy, move_unknown }),
  });
}

export async function runPlan(plan_id: string) {
  return request<OrganizeResult>('/api/organize', {
    method: 'POST',
    body: JSON.stringify({ plan_id }),
  });
}

export async function getUndoStatus() {
  return request<{ busy: boolean; run: UndoRun | null }>('/api/undo');
}

export async function undoOrganize(run_id: string) {
  return request<UndoResult>('/api/undo', { method: 'POST', body: JSON.stringify({ run_id }) });
}

export async function detectDuplicates(folder: string, recursive: boolean) {
  return request<DuplicateReport>('/api/duplicates', {
    method: 'POST',
    body: JSON.stringify({ folder, recursive }),
  });
}

export async function exportLog(save_path: string) {
  return request<{ saved: string }>('/api/export-log', {
    method: 'POST',
    body: JSON.stringify({ save_path }),
  });
}
