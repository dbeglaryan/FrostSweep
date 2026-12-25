// Runs the compiled electron/dist/python.js in plain Node with a stand-in 'electron' module.
// The fake backend is JavaScript in a file called main.py, run by Node, so no Python is needed.
const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const Module = require('node:module');
const os = require('node:os');
const path = require('node:path');

// Like backend/main.py, it takes a port, says which, and answers there.
const HEALTHY = `
  const arg = (n) => process.argv[process.argv.indexOf(n) + 1];
  const server = require('http').createServer((q, r) => {
    if (q.url === '/crash') { console.error('disk on fire'); process.exit(7); }
    if (q.url === '/away') { r.writeHead(307, { Location: '/api/health' }); r.end(); return; }
    r.end(JSON.stringify({ pid: process.pid, configDir: arg('--config-dir'), argv: process.argv,
      environment: process.env.FROSTSWEEP_TOKEN, header: q.headers['x-frostsweep-token'] }));
  }).listen(Number(arg('--port')), '127.0.0.1', () => {
    console.log('FrostSweep listens on port ' + server.address().port);
  });`;

let root, backend, electron;

function setup(mainPy) {
  // Same layout as the project: electron/dist/python.js beside backend/main.py
  fs.mkdirSync(path.join(root, 'electron', 'dist'), { recursive: true });
  fs.mkdirSync(path.join(root, 'backend'));
  fs.copyFileSync(path.join(__dirname, '..', 'dist', 'python.js'), path.join(root, 'electron', 'dist', 'python.js'));
  fs.writeFileSync(path.join(root, 'backend', 'main.py'), mainPy);
  backend = require(path.join(root, 'electron', 'dist', 'python.js'));
}

const realLoad = Module._load;
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'frostsweep-'));
  electron = { app: { isPackaged: false, getPath: (n) => path.join(root, n) } };
  Module._load = (id, ...rest) => (id === 'electron' ? electron : realLoad.call(Module, id, ...rest));
  process.env.FROSTSWEEP_PYTHON = process.execPath;
});
afterEach(async () => {
  backend.stopPython();
  Module._load = realLoad;
  delete process.env.FROSTSWEEP_PYTHON;
  await new Promise(r => setTimeout(r, 200));
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 });
});

const get = (api, url = '/api/health') => fetch(`${api.url}${url}`).then(r => r.json());
const noCrash = (detail) => assert.fail(`unexpected crash callback: ${detail}`);

async function rejectsFast(pattern) {
  const start = Date.now();
  await assert.rejects(backend.startPython(noCrash), pattern);
  assert.ok(Date.now() - start < 2000, `took ${Date.now() - start} ms`);
  assert.equal(backend.getApiInfo(), null);
}

test('starts backend/main.py and passes the user data folder', async () => {
  setup(HEALTHY);
  const api = await backend.startPython(noCrash);
  assert.deepEqual(backend.getApiInfo(), api);
  assert.match(api.url, /^http:\/\/127\.0\.0\.1:\d+$/);
  assert.equal((await get(api)).configDir, path.join(root, 'userData'));
});

test('the backend is told which process to end with', async () => {
  setup(HEALTHY);
  const { argv } = await get(await backend.startPython(noCrash));
  assert.equal(argv[argv.indexOf('--parent-pid') + 1], String(process.pid));
});

test('a missing interpreter is reported at once', async () => {
  setup(HEALTHY);
  process.env.FROSTSWEEP_PYTHON = 'no-such-python';
  await rejectsFast(/no-such-python/);
});

test('a missing packaged backend is reported at once', async () => {
  setup(HEALTHY);
  electron.app.isPackaged = true;
  process.resourcesPath = path.join(root, 'resources');
  await rejectsFast(/frostsweep-backend/);
});

test('a backend that exits at once is reported with its own error text', async () => {
  setup("console.error(\"No module named 'fastapi'\"); process.exit(3);");
  await rejectsFast(/exit code 3[^]*No module named 'fastapi'/);
});

test('two quick starts share one backend', async () => {
  setup(HEALTHY);
  const [a, b] = await Promise.all([backend.startPython(noCrash), backend.startPython(noCrash)]);
  assert.equal(a, b);
});

test('a later crash calls back once, clears the address and allows a restart', async () => {
  setup(HEALTHY);
  let crashes = 0;
  let crashed;
  const detail = new Promise(r => { crashed = r; });
  const first = await backend.startPython((d) => { crashes += 1; crashed(d); });
  await get(first, '/crash').catch(() => {});
  assert.match(await detail, /exit code 7[^]*disk on fire/);
  assert.equal(backend.getApiInfo(), null);
  await get(await backend.startPython(noCrash));
  assert.equal(crashes, 1);
});

test('a deliberate stop ends the process and is not a crash', async () => {
  setup(HEALTHY);
  let crashes = 0;
  const api = await backend.startPython(() => { crashes += 1; });
  backend.stopPython();
  assert.equal(backend.getApiInfo(), null);
  await new Promise(r => setTimeout(r, 500));
  await assert.rejects(get(api));
  assert.equal(crashes, 0);
});

test('stopping during start rejects and leaves nothing running', async () => {
  setup('setInterval(() => {}, 1000);'); // never answers
  const start = backend.startPython(noCrash);
  await new Promise(r => setTimeout(r, 300));
  backend.stopPython();
  await assert.rejects(start);
  assert.equal(backend.getApiInfo(), null);
});

test('a stop before the process exists prevents the start', async () => {
  setup(HEALTHY);
  const start = backend.startPython(noCrash);
  backend.stopPython();
  await assert.rejects(start, /stopped while it was starting/);
  assert.equal(backend.getApiInfo(), null);
});

test('a start right after a stop gets its own backend', async () => {
  setup(HEALTHY);
  const first = backend.startPython(noCrash);
  first.catch(() => {});
  await new Promise(r => setTimeout(r, 30));
  backend.stopPython();
  const api = await backend.startPython(noCrash);
  await get(api);
  assert.deepEqual(backend.getApiInfo(), api);
  await assert.rejects(first);
});

test('a restart ends a backend that hangs before the new one starts, and is not a crash', async () => {
  setup(HEALTHY.replace("if (q.url === '/crash')", "if (q.url === '/hang') while (true);\n    if (q.url === '/crash')"));
  const cp = require('node:child_process');
  const { spawn } = cp;
  const started = [];
  let together = false;
  cp.spawn = (...args) => {
    together ||= started.some(proc => proc.exitCode === null && proc.signalCode === null);
    started.push(spawn(...args));
    return started.at(-1);
  };
  try {
    const first = await backend.startPython(noCrash);
    fetch(`${first.url}/hang`).catch(() => {});
    await new Promise(r => setTimeout(r, 200));
    const second = await backend.restartPython(noCrash);
    assert.deepEqual(backend.getApiInfo(), second);
    assert.notEqual(second.token, first.token, 'a new secret');
    await get(second);
    assert.equal(started.length, 2);
    assert.equal(together, false, 'the first was gone');
  } finally {
    cp.spawn = spawn;
  }
});

test('a restart joins a start that is going on', async () => {
  setup(HEALTHY);
  const [a, b] = await Promise.all([backend.startPython(noCrash), backend.restartPython(noCrash)]);
  assert.equal(a, b);
});

test('each start has a new secret, passed in the environment and never in the arguments or the log', async () => {
  setup(HEALTHY);
  process.env.FROSTSWEEP_TOKEN = 'left over in the environment';
  const logged = [];
  const real = { log: console.log, error: console.error };
  console.log = console.error = (...words) => logged.push(words.join(' '));
  const tokens = [];
  try {
    for (let i = 0; i < 2; i += 1) {
      const api = await backend.startPython(noCrash);
      const seen = await get(api);
      assert.match(api.token, /^[0-9a-f]{64}$/);
      assert.equal(seen.environment, api.token);
      assert.ok(!seen.argv.join(' ').includes(api.token), 'other programs can read the arguments');
      assert.ok(!api.url.includes(api.token));
      tokens.push(api.token);
      backend.stopPython();
    }
  } finally {
    Object.assign(console, real);
    delete process.env.FROSTSWEEP_TOKEN;
  }
  assert.notEqual(tokens[0], tokens[1]);
  assert.ok(logged.some(line => line.includes('--port')), 'the start is logged');
  assert.ok(!logged.some(line => tokens.some(token => line.includes(token))), 'the secret is not');
});

test('a call from the main process sends the secret and follows no redirect', async () => {
  setup(HEALTHY);
  const api = await backend.startPython(noCrash);
  assert.equal((await (await backend.callBackend(api, '/api/health')).json()).header, api.token);
  await assert.rejects(backend.callBackend(api, '/away'));
  // With a body it is a POST, with the secret as well
  const posted = await (await backend.callBackend(api, '/api/health', { id: 'j1' })).json();
  assert.equal(posted.header, api.token);
});

test('the health check while it starts carries no secret', async () => {
  setup(HEALTHY.replace("if (q.url === '/crash')", `
    if (q.headers['x-frostsweep-token']) { console.error('the secret came too soon'); process.exit(9); }
    if (q.url === '/crash')`));
  assert.ok((await backend.startPython(noCrash)).token);
});

test('a program that listens on a port first is never called and never taken for the backend', async () => {
  // Another program reads the arguments of the backend and takes the port they name, if they name one.
  // It says it is healthy, as the backend would.
  const heard = [];
  const stranger = http.createServer((q, r) => { heard.push(q.headers); r.end('{"status":"ok"}'); });
  await new Promise(resolve => stranger.listen(0, '127.0.0.1', resolve));
  setup(`
    const arg = process.argv[process.argv.indexOf('--port') + 1];
    require('fs').writeFileSync(${JSON.stringify(path.join(root, 'port'))}, arg);
    setInterval(() => {}, 1000);  // the real one never comes up`);
  const start = backend.startPython(noCrash);
  let ended = false;
  start.catch(() => {}).finally(() => { ended = true; });
  while (!fs.existsSync(path.join(root, 'port')) || !fs.readFileSync(path.join(root, 'port'), 'utf8')) {
    await new Promise(r => setTimeout(r, 20));
  }
  const named = Number(fs.readFileSync(path.join(root, 'port'), 'utf8'));
  if (named) {
    await new Promise(resolve => stranger.close(resolve));
    await new Promise(resolve => stranger.listen(named, '127.0.0.1', resolve));
  }
  await new Promise(r => setTimeout(r, 1000));
  try {
    assert.equal(named, 0, 'the arguments name no port to take');
    assert.deepEqual(heard, []);
    assert.equal(ended, false, 'it still waits for the backend itself');
    assert.equal(backend.getApiInfo(), null);
  } finally {
    backend.stopPython();
    stranger.close();
    stranger.closeAllConnections();
  }
  await assert.rejects(start, /stop/);
});

test('the port is read only from a whole line, also when it comes in pieces', async () => {
  setup(HEALTHY.replace("console.log('FrostSweep listens on port ' + server.address().port);", `
    const line = 'an older line\\nFrostSweep listens on port ' + server.address().port + '\\r\\n';
    const cut = line.length - 4;  // in the middle of the number
    process.stdout.write(line.slice(0, 20));
    setTimeout(() => process.stdout.write(line.slice(20, cut)), 100);
    setTimeout(() => process.stdout.write(line.slice(cut)), 300);`));
  assert.ok((await get(await backend.startPython(noCrash))).pid);
});
