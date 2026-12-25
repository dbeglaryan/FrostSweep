// Launch a packaged FrostSweep three times with a throwaway profile and check that it really works:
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

// With killed, the app ends as in a crash, without a chance to stop its backend.
async function withApp(check, { killed = false } = {}) {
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
    const { url } = await Promise.race([check(evaluate), exited]);
    if (killed) {
      app.kill('SIGKILL');
      await gone;
    } else {
      // Close the window the way a user does, then the backend must be gone.
      evaluate('window.close()').catch(() => {});
      // Generous: on a busy Windows PC even an empty Electron app took over 30 seconds to leave memory.
      if (process.platform !== 'darwin') await until('the app to quit', () => app.exitCode !== null, 180000);
    }
    await until('the backend to stop', () => fetch(`${url}/api/health`).then(() => false, () => true), 10000);
  } finally {
    if (app.pid && app.exitCode === null && app.signalCode === null) {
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
    // The notice of a failed first try can still be there when a retry gets through, so success is checked first.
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
  // The page works under its content security policy, and the policy stops a script that is put into it.
  assert.equal(await evaluate("getComputedStyle(document.querySelector('.fr-app')).display"), 'grid', 'the styles did not load');
  // A font the policy refuses, or one that is not in the package, would leave the page in another one
  assert.equal(await evaluate("document.fonts.load('16px Figtree').then(f => f.length > 0 && f.every(x => x.status === 'loaded'))"), true, 'the fonts did not load');
  assert.deepEqual(await evaluate(`new Promise(resolve => {
    const stopped = [];
    document.addEventListener('securitypolicyviolation', e => stopped.push(e.effectiveDirective));
    const script = document.createElement('script');
    script.textContent = 'window.smokeRan = true';
    document.head.append(script);
    fetch('https://example.invalid/').catch(() => setTimeout(() => resolve([stopped.sort(), window.smokeRan === true]), 200));
  })`), [['connect-src', 'script-src-elem'], false], 'the content security policy');
  // The address and the secret of this start. Never print the secret, also not in an error.
  const api = await evaluate('window.electronAPI.getApiInfo()');
  assert.ok(typeof api?.url === 'string' && api.token?.length >= 32, 'the page got no address and secret');
  return api;
}

const saveRule = (name) => ({
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ name, extensions: ['.smoke'], destination: profile }),
});

// The packaged backend must refuse a call without the secret of this start, or with a wrong one, and
// do nothing. A program on this computer can call it with any headers, so this does too.
async function checkSecret({ url, token }) {
  const secret = { 'X-FrostSweep-Token': token };
  const codeOf = async (path, opts) => {
    const res = await fetch(`${url}${path}`, opts);
    return res.ok ? 'allowed' : `${res.status} ${(await res.json()).code}`;
  };
  for (const [what, header] of [['no secret', {}], ['a wrong secret', { 'X-FrostSweep-Token': 'x'.repeat(token.length) }]]) {
    assert.equal(await codeOf('/api/config', { headers: header }), '401 wrong_token', `reading settings with ${what}`);
    const save = saveRule('smoke_refused');
    save.headers = { ...save.headers, ...header };
    assert.equal(await codeOf('/api/categories', save), '401 wrong_token', `adding a rule with ${what}`);
  }
  assert.equal(await codeOf('/api/config', { headers: { ...secret, Origin: 'https://example.com' } }), '403 wrong_origin', 'another page');
  const settings = await (await fetch(`${url}/api/config`, { headers: secret })).json();
  assert.ok(settings.categories.length > 0, 'the secret does not open the settings');
  assert.ok(!settings.categories.includes('smoke_refused'), 'a refused call changed the settings');
}

// The window must not go to another page, because its preload bridge goes along. The backend's own
// health reply stands for that page: it needs no network, and Chromium itself has nothing against it.
async function checkNavigation(evaluate, { url }) {
  const before = await evaluate('location.href');
  assert.equal(await evaluate("window.open('about:blank') === null"), true, 'a new window opened');
  await evaluate(`void (location.href = ${JSON.stringify(`${url}/api/health`)})`);
  await sleep(1000);
  assert.equal(await evaluate('location.href'), before, 'the window went to another page');
}

try {
  await withApp(async (evaluate) => {
    const api = await checkUi(evaluate);
    await checkSecret(api);
    await checkNavigation(evaluate, api);
    // From the page, as the page itself calls. The secret stays in the page's own code.
    const save = saveRule('smoke_test');
    await evaluate(`window.electronAPI.getApiInfo().then(({ url, token }) => fetch(url + '/api/categories', {
      method: 'POST', headers: { ...${JSON.stringify(save.headers)}, 'X-FrostSweep-Token': token },
      body: ${JSON.stringify(save.body)},
    })).then(r => { if (!r.ok) throw new Error('status ' + r.status); })`);
    return api;
  });
  assert.ok(fs.existsSync(path.join(profile, 'frostsweep_config.json')), 'settings are not in the user data folder');
  await withApp(async (evaluate) => {
    const api = await checkUi(evaluate);
    assert.match(await evaluate('document.body.innerText'), /smoke.test/i, 'the category was lost after a restart');
    return api;
  });
  await withApp(checkUi, { killed: true });
  console.log('SMOKE OK: the app starts, reaches its backend, refuses calls without the secret, keeps settings, stops cleanly and leaves no backend behind when it is killed');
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
