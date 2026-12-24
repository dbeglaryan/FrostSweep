// Launch a packaged FrostSweep twice with a throwaway profile and check that it really works:
//   node scripts/smoke.mjs [path to the program]
// It talks to the real window over Chromium's debugging port, so the app needs no test code.
// It never chooses a folder, so nothing is looked through or moved, and no user file is touched.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

const DEFAULT_APP = {
  win32: 'release/win-unpacked/FrostSweep.exe',
  linux: 'release/linux-unpacked/frostsweep',
  darwin: `release/mac${process.arch === 'arm64' ? '-arm64' : ''}/FrostSweep.app/Contents/MacOS/FrostSweep`,
}[process.platform];

const appPath = path.resolve(process.argv[2] ?? DEFAULT_APP);
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'frostsweep-smoke-'));
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

async function until(what, check, timeoutMs = 60000) {
  const deadline = Date.now() + timeoutMs;
  let last;
  while (Date.now() < deadline) {
    try {
      last = undefined;
      const value = await check();
      if (value) return value;
    } catch (err) { last = err; }
    await sleep(250);
  }
  throw new Error(`Timed out waiting for ${what}${last ? ` (${last.message})` : ''}`);
}

const freePort = () => new Promise((resolve) => {
  const server = net.createServer().listen(0, '127.0.0.1', () => {
    const { port } = server.address();
    server.close(() => resolve(port));
  });
});

async function connect(debugPort) {
  const page = await until('the window', async () => {
    const targets = await (await fetch(`http://127.0.0.1:${debugPort}/json/list`)).json();
    return targets.find(t => t.type === 'page');
  });
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = () => reject(new Error('debugger refused')); });
  let id = 0;
  const waiting = new Map();
  ws.onmessage = ({ data }) => {
    const msg = JSON.parse(data);
    waiting.get(msg.id)?.(msg);
    waiting.delete(msg.id);
  };
  // Run an expression in the page and return its value
  return async (expression) => {
    const msg = await new Promise((resolve) => {
      waiting.set(++id, resolve);
      ws.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression, awaitPromise: true, returnByValue: true } }));
    });
    if (msg.error || msg.result.exceptionDetails) {
      throw new Error(msg.error?.message ?? msg.result.exceptionDetails.exception?.description ?? 'page error');
    }
    return msg.result.result.value;
  };
}

async function withApp(check) {
  const debugPort = await freePort();
  const app = spawn(appPath, [
    `--remote-debugging-port=${debugPort}`,
    `--user-data-dir=${profile}`,
    '--disable-gpu', // CI machines have no GPU
  ], { stdio: 'inherit' });
  const exited = new Promise((_, reject) => {
    app.once('error', reject);
    app.once('exit', code => reject(new Error(`The app closed early (exit code ${code})`)));
  });
  exited.catch(() => {});
  const gone = new Promise(resolve => app.once('exit', resolve));
  try {
    const evaluate = await Promise.race([connect(debugPort), exited]);
    const port = await Promise.race([check(evaluate), exited]);
    // Close the window the way a user does, then the backend must be gone.
    evaluate('window.close()').catch(() => {});
    // Generous: on a busy Windows PC even an empty Electron app took over 30 seconds to leave memory.
    if (process.platform !== 'darwin') await until('the app to quit', () => app.exitCode !== null, 180000);
    await until('the backend to stop', () => fetch(`http://127.0.0.1:${port}/api/health`).then(() => false, () => true), 10000);
  } finally {
    if (app.pid && app.exitCode === null) {
      app.kill();
      await gone;
    }
  }
}

// Ctrl+4 (Cmd+4 on a Mac) opens Rules, as a person would press it. The nav pane's Rules button is
// the way back if the key did not reach the page.
const OPEN_RULES = `(() => {
  const mac = window.electronAPI?.getPlatform() === 'darwin';
  window.dispatchEvent(new KeyboardEvent('keydown', {
    key: '4', code: 'Digit4', ctrlKey: !mac, metaKey: mac, bubbles: true, cancelable: true,
  }));
  if (!document.querySelector('[data-view="rules"][aria-current]')) {
    document.querySelector('[data-view="rules"]')?.click();
  }
})()`;

async function checkUi(evaluate) {
  // The window opens on Tidy's first question. Nothing here answers it, so no folder is read.
  await until('the welcome question', async () => /Which folder is messy\?/.test(await evaluate('document.body.innerText')));
  // The rules come only from the UI's own request to the backend, and the Rules view lists them.
  await until('the UI to show its rules', async () => {
    const body = await evaluate('document.body.innerText');
    // A failed first try stays in the log after a retry gets through, so success is checked first.
    if (/\bInstallers\b/.test(body)) return true;  // a rule of a new install
    await evaluate(OPEN_RULES);
    // The notice the page shows when its first request to the file service gets no answer.
    if (body.includes('file service is not running')) {
      throw new Error(body.split('\n').find(l => l.includes('file service is not running')));
    }
    return false;
  }).catch(async (err) => {
    throw new Error(`${err.message}\nAddress: ${await evaluate('location.href')}\nRequests: ${await evaluate(
      "performance.getEntriesByType('resource').map(r => r.name).filter(n => n.includes('/api/')).join(' ')")}`);
  });
  assert.match(await evaluate('location.href'), /^file:.*frontend\/dist\/index\.html$/);
  return evaluate('window.electronAPI.getApiPort()');
}

try {
  await withApp(async (evaluate) => {
    const port = await checkUi(evaluate);
    await evaluate(`fetch('http://127.0.0.1:${port}/api/categories', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'smoke_test', extensions: ['.smoke'], destination: ${JSON.stringify(profile)} }),
    }).then(r => { if (!r.ok) throw new Error('status ' + r.status); })`);
    return port;
  });
  assert.ok(fs.existsSync(path.join(profile, 'frostsweep_config.json')), 'settings are not in the user data folder');
  await withApp(async (evaluate) => {
    const port = await checkUi(evaluate);
    assert.match(await evaluate('document.body.innerText'), /smoke.test/i, 'the category was lost after a restart');
    return port;
  });
  console.log('SMOKE OK: the app starts, reaches its backend, keeps settings and stops cleanly');
} catch (err) {
  console.error(`SMOKE FAILED: ${err.message}`);
  process.exitCode = 1;
} finally {
  try {
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
  } catch {
    console.error(`Could not remove the temporary profile ${profile}`);
  }
}
