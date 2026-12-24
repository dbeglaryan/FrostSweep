import { spawn, ChildProcess } from 'child_process';
import * as path from 'path';
import * as net from 'net';
import { app } from 'electron';

// Compiled code runs from <root>/electron/dist, so the project root is two folders up.
const APP_ROOT = path.join(__dirname, '..', '..');
const START_TIMEOUT_MS = 60000;

let pythonProcess: ChildProcess | null = null;
let starting: Promise<number> | null = null;
let apiPort: number | null = null; // set only while a healthy backend is running
let stops = 0; // raised by stopPython(), so a start that has not spawned yet can see it

function findFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      if (addr && typeof addr === 'object') {
        const port = addr.port;
        server.close(() => resolve(port));
      } else {
        reject(new Error('Could not find free port'));
      }
    });
    server.on('error', reject);
  });
}

function getBackendCommand(port: number): { command: string; args: string[] } {
  const args = ['--port', String(port), '--config-dir', app.getPath('userData')];
  if (app.isPackaged) {
    const ext = process.platform === 'win32' ? '.exe' : '';
    return { command: path.join(process.resourcesPath, 'backend', `frostsweep-backend${ext}`), args };
  }
  const command = process.env.FROSTSWEEP_PYTHON || (process.platform === 'win32' ? 'python' : 'python3');
  return { command, args: [path.join(APP_ROOT, 'backend', 'main.py'), ...args] };
}

/**
 * Start the backend and resolve with its port once it answers.
 * Rejects as soon as the process cannot run or exits, with its last error output.
 * onCrash is called if a backend that was healthy stops without stopPython().
 */
export function startPython(onCrash: (detail: string) => void): Promise<number> {
  if (apiPort !== null) return Promise.resolve(apiPort);
  if (!starting) {
    const mine: Promise<number> = launch(onCrash).finally(() => {
      if (starting === mine) starting = null;
    });
    starting = mine;
  }
  return starting;
}

async function launch(onCrash: (detail: string) => void): Promise<number> {
  const stopsBefore = stops;
  const port = await findFreePort();
  if (stops !== stopsBefore) throw new Error('The backend was stopped while it was starting.');
  const { command, args } = getBackendCommand(port);
  console.log(`Starting Python backend: ${command} ${args.join(' ')}`);

  const proc = spawn(command, args, {
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true, // the backend is a console program; never show its window
  });
  pythonProcess = proc;

  let errorTail = '';
  proc.stdout?.on('data', (data: Buffer) => {
    console.log(`[backend] ${data.toString().trim()}`);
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

  try {
    await Promise.race([waitForHealth(port, isCurrent), ended]);
  } catch (err) {
    if (isCurrent()) stopPython();
    throw err;
  }

  apiPort = port;
  ended.catch((err: Error) => {
    if (!isCurrent()) return;
    pythonProcess = null;
    apiPort = null;
    onCrash(err.message);
  });
  return port;
}

export function stopPython() {
  stops += 1;
  starting = null; // a new start must not join the one being stopped
  const proc = pythonProcess;
  if (!proc) return;

  console.log('Stopping Python backend...');
  pythonProcess = null;
  apiPort = null;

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

/** Port of the running backend, or null when there is none. */
export function getApiPort(): number | null {
  return apiPort;
}

async function waitForHealth(port: number, isCurrent: () => boolean): Promise<void> {
  const deadline = Date.now() + START_TIMEOUT_MS;
  while (isCurrent() && Date.now() < deadline) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(2000) });
      if (res.ok && isCurrent()) return;
    } catch {
      // Backend not ready yet
    }
    await new Promise(r => setTimeout(r, 200));
  }
  throw new Error(isCurrent()
    ? `The backend did not answer within ${START_TIMEOUT_MS / 1000} seconds.`
    : 'The backend was stopped while it was starting.');
}
