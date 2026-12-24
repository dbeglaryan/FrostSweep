import type {
  ScanResult, Plan, OrganizeResult, UndoResult, UndoRun,
  DuplicateReport, ConfigResponse, FilterParams,
} from '../types';

/**
 * A request that did not work. status is the HTTP status, or 0 when the file service could not be
 * reached at all. code is the engine's error code once it sends one (E10 in section 12 of the
 * design), else null. message is the technical text: lib/errors.ts turns the error into the words
 * the page shows, and the text itself only goes to the console.
 */
export class ApiError extends Error {
  readonly status: number;
  readonly code: string | null;

  constructor(status: number, message: string, code: string | null = null) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

// Every request tells these whether the file service answered, so the page knows when it stops and
// when it is back, whichever request found out.
const answerListeners = new Set<(answered: boolean) => void>();

/** Calls `listener` after each request with whether the file service answered. Returns the way to stop. */
export function onAnswer(listener: (answered: boolean) => void): () => void {
  answerListeners.add(listener);
  return () => { answerListeners.delete(listener); };
}

function noAnswer(error: ApiError): ApiError {
  answerListeners.forEach(listener => listener(false));
  return error;
}

// In the desktop app the file service listens on a random port that can change after a restart,
// so ask for it on each request. In a plain browser there is no bridge and the README port is used.
async function apiBase(): Promise<string> {
  if (!window.electronAPI) return 'http://127.0.0.1:19542';
  const port = await window.electronAPI.getApiPort();
  if (!port) throw noAnswer(new ApiError(0, 'The desktop app has no port for the file service: it is not running.'));
  return `http://127.0.0.1:${port}`;
}

async function request<T>(path: string, opts?: RequestInit): Promise<T> {
  const url = `${await apiBase()}${path}`;
  let res: Response;
  try {
    res = await fetch(url, { headers: { 'Content-Type': 'application/json' }, ...opts });
  } catch (e) {
    throw noAnswer(new ApiError(0, `No answer from ${url}: ${e instanceof Error ? e.message : String(e)}`));
  }
  // Any reply, even a refusal, means the file service is running.
  answerListeners.forEach(listener => listener(true));
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    // FastAPI sends one sentence, or for a request it cannot read (422) a list of problems.
    const detail = typeof body.detail === 'string' ? body.detail
      : body.detail ? JSON.stringify(body.detail) : `Status ${res.status} from ${url}`;
    throw new ApiError(res.status, detail, typeof body.code === 'string' ? body.code : null);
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
