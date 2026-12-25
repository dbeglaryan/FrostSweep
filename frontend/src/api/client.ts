import type {
  HistoryFile, HistoryRun, RunRecord, Plan, OrganizeResult, OriginsReply, UndoResult, UndoRun,
  DuplicateReport, ConfigResponse, FilterParams,
} from '../types';

/**
 * A request that did not work. status is the HTTP status, or 0 when the file service could not be
 * reached at all. code is the engine's error code, or null from
 * an older file service. writeCause is why a write failed, for the codes that say: 'no_space',
 * 'no_permission' or 'other'. message is the technical text: lib/errors.ts turns the error into
 * the words the page shows, and the text itself only goes to the console.
 */
export class ApiError extends Error {
  readonly status: number;
  readonly code: string | null;
  readonly writeCause: string | null;

  constructor(status: number, message: string, code: string | null = null, writeCause: string | null = null) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.writeCause = writeCause;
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

// In the desktop app the file service listens on a random port and asks for a secret, and both change
// when it restarts, so ask for them on each request. In a plain browser there is no bridge: the README
// port is used, where a file service in development mode asks for no secret.
async function service(): Promise<{ url: string; token: string | null }> {
  if (!window.electronAPI) return { url: 'http://127.0.0.1:19542', token: null };
  const info = await window.electronAPI.getApiInfo();
  if (!info) throw noAnswer(new ApiError(0, 'The desktop app has no address for the file service: it is not running.'));
  return info;
}

type Options = Pick<RequestInit, 'method' | 'body' | 'signal'>;

/** The file service says at once what it does, also while it works. One silent for this long hangs. */
export const SILENT_MS = 10000;

/**
 * Send one request. When the file service refuses the secret, it may have started again between
 * asking for the secret and sending it. It did nothing then, so the request goes once more if the
 * desktop app has another secret by now.
 */
async function request<T>(path: string, opts?: Options): Promise<T> {
  const used = await service();
  try {
    return await send<T>(used, path, opts);
  } catch (e) {
    if (!(e instanceof ApiError) || e.status !== 401 || used.token === null) throw e;
    const now = await service();
    if (now.token === used.token) throw e;
    return send<T>(now, path, opts);
  }
}

async function send<T>(
  { url: base, token }: { url: string; token: string | null }, path: string, opts?: Options,
): Promise<T> {
  const url = `${base}${path}`;
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (token !== null) headers['X-FrostSweep-Token'] = token;
  let res: Response;
  try {
    // The file service never redirects. Following a redirect would send the secret along.
    res = await fetch(url, { ...opts, headers, redirect: 'error' });
  } catch (e) {
    const why = `No answer from ${url}: ${e instanceof Error ? e.message : String(e)}`;
    // A new file service runs since: the request went with the old one, and nothing is wrong now
    const now = token === null ? null : await window.electronAPI?.getApiInfo().catch(() => null);
    if (now && now.token !== token) throw new ApiError(0, why, 'restarted');
    throw noAnswer(new ApiError(0, why));
  }
  // Any reply, even a refusal, means the file service is running.
  answerListeners.forEach(listener => listener(true));
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    // FastAPI sends one sentence, or for a request it cannot read (422) a list of problems.
    const detail = typeof body.detail === 'string' ? body.detail
      : body.detail ? JSON.stringify(body.detail) : `Status ${res.status} from ${url}`;
    const text = (value: unknown) => (typeof value === 'string' ? value : null);
    throw new ApiError(res.status, detail, text(body.code), text(body.cause));
  }
  return res.json();
}

/** The version of the file service, or null when it says none. */
export async function getServiceVersion(): Promise<string | null> {
  const { version } = await request<{ version?: unknown }>('/api/health');
  return typeof version === 'string' && version !== '' ? version : null;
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

export async function deleteRule(name: string) {
  return request<ConfigResponse>(`/api/categories/${encodeURIComponent(name)}`, { method: 'DELETE' });
}

export async function getRecentFolders() {
  return request<{ folders: string[] }>('/api/recent-folders');
}

/**
 * What happens to a file whose name is taken in the folder it would go to. It is not a setting:
 * an exact copy of the file already there stays where it is, and a
 * different file moves and gets a number. The file service's other value, "Rename", would move the
 * copy as well.
 */
const NAME_TAKEN: 'Rename' | 'Skip duplicates' = 'Skip duplicates';

/**
 * Ask for a plan. Nothing moves until runPlan is called with its id. Looking through a folder is
 * making its plan, so the page has no other way to look. move_unknown is always sent: files that
 * fit no rule stay where they are unless the person chose otherwise.
 */
export async function makePlan(folder: string, recursive: boolean, filters: FilterParams, move_unknown: boolean) {
  return request<Plan>('/api/preview', {
    method: 'POST',
    body: JSON.stringify({ folder, recursive, filters, dup_strategy: NAME_TAKEN, move_unknown }),
  });
}

/** The site each of these files of the newest plan was downloaded from: at most 200 in one call. */
export async function getOrigins(plan_id: string, sources: string[]) {
  return request<OriginsReply>('/api/origins', {
    method: 'POST',
    body: JSON.stringify({ plan_id, sources }),
  });
}

export async function runPlan(plan_id: string) {
  return request<OrganizeResult>('/api/organize', {
    method: 'POST',
    body: JSON.stringify({ plan_id }),
  });
}

/**
 * The job the file service is doing: making a plan (preview), moving files (organize), putting them
 * back (undo) or looking for copies (duplicates). The counts are true counts of files. When nothing
 * runs, running and cancelled are false, current is 0 and the others are null.
 */
export interface JobStatus {
  running: boolean;
  id: string | null;
  kind: 'preview' | 'organize' | 'undo' | 'duplicates' | null;
  current: number;       // the file it has come to, counted from 1, so current - 1 are done
  total: number | null;  // null while it is not known, as when a folder is being looked through
  file: string | null;   // the full path of that file: for a move or an undo, the one it leaves or goes back to
  cancelled: boolean;    // told to stop, and not ended yet
}

export async function getJob() {
  // No other request has a limit, as moving files or looking through a folder can take long
  return request<JobStatus>('/api/job', { signal: AbortSignal.timeout(SILENT_MS) });
}

/**
 * Stop the job with this id, from getJob. cancelled is false when that job has ended already, so a
 * Stop that comes late never stops the next one. A move or an undo ends after the file on its way.
 */
export async function cancelJob(id: string) {
  return request<{ cancelled: boolean }>('/api/job/cancel', { method: 'POST', body: JSON.stringify({ id }) });
}

export async function getUndoStatus() {
  return request<{ busy: boolean; run: UndoRun | null }>('/api/undo');
}

/** Put back the files of this run, the latest or an older one, or only these items of it. */
export async function undoOrganize(run_id: string, items?: number[]) {
  return request<UndoResult>('/api/undo', { method: 'POST', body: JSON.stringify({ run_id, items }) });
}

/** Some of the runs, newest first. unreadable is how many records could not be read. */
export async function getHistory(offset: number, limit: number) {
  return request<{ runs: HistoryRun[]; total: number; unreadable: number }>(`/api/history?offset=${offset}&limit=${limit}`);
}

/** The moved files whose old or new name holds query. With more, there are more than total. */
export async function findMoved(query: string, offset: number, limit: number) {
  return request<{ files: HistoryFile[]; total: number; more: boolean }>(
    `/api/history?query=${encodeURIComponent(query)}&offset=${offset}&limit=${limit}`);
}

/** One run, and the folders its files went to. */
export async function getRun(run_id: string) {
  return request<RunRecord>(`/api/history?run_id=${encodeURIComponent(run_id)}&limit=1`);
}

/** Forget every run. No file is touched. kept is how many records could not be cleared. */
export async function clearHistory() {
  return request<{ forgotten: number; kept: number }>('/api/history', { method: 'DELETE' });
}

export async function detectDuplicates(folder: string, recursive: boolean) {
  return request<DuplicateReport>('/api/duplicates', {
    method: 'POST',
    body: JSON.stringify({ folder, recursive }),
  });
}

/** Save the moves of a run, or without one, of the latest. */
export async function exportLog(save_path: string, run_id?: string) {
  return request<{ saved: string }>('/api/export-log', {
    method: 'POST',
    body: JSON.stringify({ save_path, run_id }),
  });
}
