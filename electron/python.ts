import { spawn, ChildProcess } from 'child_process';
import { randomBytes } from 'crypto';
import * as path from 'path';
import { app } from 'electron';

// Compiled code runs from <root>/electron/dist, so the project root is two folders up.
const APP_ROOT = path.join(__dirname, '..', '..');
const START_TIMEOUT_MS = 60000;
// How long a backend that was stopped may take to end. On macOS and Linux it is killed after 3 seconds.
const END_TIMEOUT_MS = 10000;

/** The header that carries the backend's secret. The backend refuses every call without it. */
export const TOKEN_HEADER = 'X-FrostSweep-Token';

/** Where the running backend answers, and the secret it asks for. Never log or print this. */
export interface ApiInfo {
  url: string;
  token: string;
}

let pythonProcess: ChildProcess | null = null;
let starting: Promise<ApiInfo> | null = null;
let api: ApiInfo | null = null; // set only while a healthy backend is running
let leaving: ChildProcess | null = null; // stopped, and perhaps not out of memory yet
let stops = 0; // raised by stopPython(), so a start that has not spawned yet can see it

// The line the backend prints once it has its port. backend/main.py writes it.
const LISTENS = /^FrostSweep listens on port (\d+)\r?$/m;

function getBackendCommand(): { command: string; args: string[] } {
  // Port 0: the backend takes any free one itself and says which. A port chosen here would be free
  // until the backend is up, and another program that took it meanwhile would be told the secret.
  // The parent is this process: when it crashes or is killed, it cannot stop the backend, so the
  // backend sees that it is gone, finishes the file it is moving and ends.
  const args = ['--port', '0', '--config-dir', app.getPath('userData'), '--parent-pid', String(process.pid)];
  if (app.isPackaged) {
    const ext = process.platform === 'win32' ? '.exe' : '';
    return { command: path.join(process.resourcesPath, 'backend', `frostsweep-backend${ext}`), args };
  }
  const command = process.env.FROSTSWEEP_PYTHON || (process.platform === 'win32' ? 'python' : 'python3');
  return { command, args: [path.join(APP_ROOT, 'backend', 'main.py'), ...args] };
}

/**
 * Start the backend and resolve with its address and secret once it answers.
 * Rejects as soon as the process cannot run or exits, with its last error output.
 * onCrash is called if a backend that was healthy stops without stopPython().
 */
export function startPython(onCrash: (detail: string) => void): Promise<ApiInfo> {
  if (api !== null) return Promise.resolve(api);
  if (!starting) {
    const mine: Promise<ApiInfo> = launch(onCrash).finally(() => {
      if (starting === mine) starting = null;
    });
    starting = mine;
  }
  return starting;
}

async function launch(onCrash: (detail: string) => void): Promise<ApiInfo> {
  // Not in the same breath as startPython(), so a stop right after it still prevents the start.
  const stopsBefore = stops;
  await Promise.resolve();
  if (stops !== stopsBefore) throw new Error('The backend was stopped while it was starting.');
  // A new secret for each start, so one from an earlier start is worth nothing. It goes in the
  // environment and never in the arguments: other programs can read those, and they are logged below.
  const token = randomBytes(32).toString('hex');
  const { command, args } = getBackendCommand();
  console.log(`Starting Python backend: ${command} ${args.join(' ')}`);

  const proc = spawn(command, args, {
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, FROSTSWEEP_TOKEN: token },
    windowsHide: true, // the backend is a console program; never show its window
  });
  pythonProcess = proc;

  let errorTail = '';
  const listens = new Promise<string>(resolve => {
    let said: string | null = '';  // null once the port is known
    proc.stdout?.on('data', (data: Buffer) => {
      console.log(`[backend] ${data.toString().trim()}`);
      if (said === null) return;
      said += data.toString();  // a line can come in two pieces
      // Only a whole line, or half a number would be taken for the port
      const port = LISTENS.exec(said.slice(0, said.lastIndexOf('\n') + 1))?.[1];
      if (port === undefined) return;
      said = null;
      resolve(`http://127.0.0.1:${port}`);
    });
  });
  proc.stderr?.on('data', (data: Buffer) => {
    errorTail = (errorTail + data.toString()).slice(-1500);
    console.error(`[backend] ${data.toString().trim()}`);
  });

  const ended = new Promise<never>((_, reject) => {
    proc.once('error', (err) => reject(new Error(`Could not run ${command}\n${err.message}`)));
    // 'close' fires after stderr is fully read, so the message has the real cause.
    proc.once('close', (code, signal) => {
      console.log(`Python backend exited with code ${code ?? signal}`);
      reject(new Error(`The backend stopped (exit code ${code ?? signal}).\n\n${errorTail.trim()}`));
    });
  });

  // stopPython() clears or replaces pythonProcess, so this is false after a deliberate stop.
  const isCurrent = () => pythonProcess === proc;

  let mine: ApiInfo;
  try {
    mine = { url: await Promise.race([waitForAnswer(listens, isCurrent), ended]), token };
  } catch (err) {
    if (isCurrent()) stopPython();
    throw err;
  }

  api = mine;
  ended.catch((err: Error) => {
    if (!isCurrent()) return;
    pythonProcess = null;
    api = null;
    onCrash(err.message);
  });
  return mine;
}

export function stopPython() {
  stops += 1;
  starting = null; // a new start must not join the one being stopped
  const proc = pythonProcess;
  if (!proc) return;

  console.log('Stopping Python backend...');
  pythonProcess = null;
  api = null;
  if (proc.exitCode === null && proc.signalCode === null) {
    leaving = proc;
    proc.once('exit', () => { if (leaving === proc) leaving = null; });
  }

  if (process.platform === 'win32') {
    // On Windows, kill() always terminates immediately
    proc.kill();
  } else {
    // On Unix, try graceful SIGTERM first, then force SIGKILL after timeout
    proc.kill('SIGTERM');
    setTimeout(() => {
      try {
        // Check if process is still alive (kill(0) throws if dead)
        process.kill(proc.pid!, 0);
        proc.kill('SIGKILL');
      } catch {
        // Process already exited — nothing to do
      }
    }, 3000);
  }
}

/**
 * End the backend if one runs, wait until it is out of memory, and start a new one with a new secret.
 * Two backends never work on the same files. The caller makes sure that the old one moves none.
 */
export async function restartPython(onCrash: (detail: string) => void): Promise<ApiInfo> {
  if (api !== null) stopPython();
  const deadline = Date.now() + END_TIMEOUT_MS;
  while (leaving !== null) {
    if (Date.now() > deadline) throw new Error('The backend that was stopped does not end.');
    await new Promise(r => setTimeout(r, 50));
  }
  return startPython(onCrash);
}

/** Address and secret of the running backend, or null when there is none. */
export function getApiInfo(): ApiInfo | null {
  return api;
}

/**
 * Call the running backend from the main process. Every call sends the secret. The backend never
 * redirects, so a redirect is an error: following one would send the secret to wherever it points.
 * With a body, the call is a POST.
 */
export function callBackend(to: ApiInfo, path: string, body?: object): Promise<Response> {
  return fetch(`${to.url}${path}`, {
    ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}),
    headers: { [TOKEN_HEADER]: to.token, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    redirect: 'error',
    signal: AbortSignal.timeout(2000),
  });
}

/** Wait until the backend has said its port and answers there. Gives its address. */
async function waitForAnswer(listens: Promise<string>, isCurrent: () => boolean): Promise<string> {
  const deadline = Date.now() + START_TIMEOUT_MS;
  let url: string | null = null;
  void listens.then(said => { url = said; });
  while (isCurrent() && Date.now() < deadline) {
    if (url !== null) {
      try {
        // Without the secret, which health does not ask for
        const res = await fetch(`${url}/api/health`, { redirect: 'error', signal: AbortSignal.timeout(2000) });
        if (res.ok && isCurrent()) return url;
      } catch {
        // Not ready yet
      }
    }
    await new Promise(r => setTimeout(r, 100));
  }
  throw new Error(isCurrent()
    ? `The backend did not answer within ${START_TIMEOUT_MS / 1000} seconds.`
    : 'The backend was stopped while it was starting.');
}
