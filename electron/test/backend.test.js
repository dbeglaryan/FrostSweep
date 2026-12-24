// Runs the compiled electron/dist/python.js in plain Node with a stand-in 'electron' module.
// The fake backend is JavaScript in a file called main.py, run by Node, so no Python is needed.
const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const os = require('node:os');
const path = require('node:path');

const HEALTHY = `
  const arg = (n) => process.argv[process.argv.indexOf(n) + 1];
  require('http').createServer((q, r) => {
    if (q.url === '/crash') { console.error('disk on fire'); process.exit(7); }
    r.end(JSON.stringify({ pid: process.pid, configDir: arg('--config-dir') }));
  }).listen(Number(arg('--port')), '127.0.0.1');`;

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

const get = (port, url = '/api/health') => fetch(`http://127.0.0.1:${port}${url}`).then(r => r.json());
const noCrash = (detail) => assert.fail(`unexpected crash callback: ${detail}`);

async function rejectsFast(pattern) {
  const start = Date.now();
  await assert.rejects(backend.startPython(noCrash), pattern);
  assert.ok(Date.now() - start < 2000, `took ${Date.now() - start} ms`);
  assert.equal(backend.getApiPort(), null);
}

test('starts backend/main.py and passes the user data folder', async () => {
  setup(HEALTHY);
  const port = await backend.startPython(noCrash);
  assert.equal(backend.getApiPort(), port);
  assert.equal((await get(port)).configDir, path.join(root, 'userData'));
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

test('a later crash calls back once, clears the port and allows a restart', async () => {
  setup(HEALTHY);
  let crashes = 0;
  let crashed;
  const detail = new Promise(r => { crashed = r; });
  const first = await backend.startPython((d) => { crashes += 1; crashed(d); });
  await get(first, '/crash').catch(() => {});
  assert.match(await detail, /exit code 7[^]*disk on fire/);
  assert.equal(backend.getApiPort(), null);
  await get(await backend.startPython(noCrash));
  assert.equal(crashes, 1);
});

test('a deliberate stop ends the process and is not a crash', async () => {
  setup(HEALTHY);
  let crashes = 0;
  const port = await backend.startPython(() => { crashes += 1; });
  backend.stopPython();
  assert.equal(backend.getApiPort(), null);
  await new Promise(r => setTimeout(r, 500));
  await assert.rejects(get(port));
  assert.equal(crashes, 0);
});

test('stopping during start rejects and leaves nothing running', async () => {
  setup('setInterval(() => {}, 1000);'); // never answers
  const start = backend.startPython(noCrash);
  await new Promise(r => setTimeout(r, 300));
  backend.stopPython();
  await assert.rejects(start);
  assert.equal(backend.getApiPort(), null);
});

test('a stop before the process exists prevents the start', async () => {
  setup(HEALTHY);
  const start = backend.startPython(noCrash);
  backend.stopPython();
  await assert.rejects(start, /stopped while it was starting/);
  assert.equal(backend.getApiPort(), null);
});

test('a start right after a stop gets its own backend', async () => {
  setup(HEALTHY);
  const first = backend.startPython(noCrash);
  first.catch(() => {});
  await new Promise(r => setTimeout(r, 30));
  backend.stopPython();
  const port = await backend.startPython(noCrash);
  await get(port);
  assert.equal(backend.getApiPort(), port);
  await assert.rejects(first);
});
