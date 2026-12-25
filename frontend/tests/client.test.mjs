// How the page calls the file service: where, with which secret, and what it sends for the job.
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { ApiError, cancelJob, getConfig, getJob, onAnswer, runPlan, SILENT_MS } from '../src/api/client.ts';
import { planStopped } from '../src/lib/errors.ts';

const realFetch = globalThis.fetch;
let calls;
let reply;

beforeEach(() => {
  calls = [];
  reply = { ok: true };
  globalThis.window = {};
  globalThis.fetch = async (url, opts) => {
    calls.push({ url, ...opts });
    return new Response(JSON.stringify(reply), { status: 200 });
  };
});
afterEach(() => {
  globalThis.fetch = realFetch;
  delete globalThis.window;
});

test('in the desktop app each request asks for the address and sends its secret', async () => {
  // Both change when the file service restarts
  const starts = [{ url: 'http://127.0.0.1:4001', token: 'one' }, { url: 'http://127.0.0.1:4002', token: 'two' }];
  window.electronAPI = { getApiInfo: async () => starts.shift() };
  await getConfig();
  await runPlan('p1');
  assert.deepEqual(calls.map(c => c.url), ['http://127.0.0.1:4001/api/config', 'http://127.0.0.1:4002/api/organize']);
  assert.deepEqual(calls.map(c => c.headers['X-FrostSweep-Token']), ['one', 'two']);
  assert.equal(calls[1].headers['Content-Type'], 'application/json', 'a request with a body keeps its other headers');
  assert.equal(calls[1].method, 'POST');
  assert.ok(calls.every(c => c.redirect === 'error'), 'a redirect would take the secret along');
});

test('without a file service nothing is sent, and the page is told', async () => {
  window.electronAPI = { getApiInfo: async () => null };
  const answers = [];
  const stop = onAnswer(answered => answers.push(answered));
  await assert.rejects(getConfig(), err => err instanceof ApiError && err.status === 0);
  stop();
  assert.deepEqual(calls, []);
  assert.deepEqual(answers, [false]);
});

test('a plain browser uses the port of the README and has no secret to send', async () => {
  await getConfig();
  assert.equal(calls[0].url, 'http://127.0.0.1:19542/api/config');
  assert.ok(!('X-FrostSweep-Token' in calls[0].headers));
});

test('a refused secret is asked for once more, and the request goes again only with another one', async () => {
  const refuse = new Set(['old', 'same']);
  globalThis.fetch = async (url, opts) => {
    calls.push({ url, ...opts });
    const bad = refuse.has(opts.headers['X-FrostSweep-Token']);
    return new Response(JSON.stringify(bad ? { detail: 'No', code: 'wrong_token' } : {}), { status: bad ? 401 : 200 });
  };
  const infos = ['old', 'new'];
  window.electronAPI = { getApiInfo: async () => ({ url: 'http://127.0.0.1:4001', token: infos.shift() ?? 'same' }) };
  await runPlan('p1');
  assert.deepEqual(calls.map(c => [c.headers['X-FrostSweep-Token'], c.body]), [['old', '{"plan_id":"p1"}'], ['new', '{"plan_id":"p1"}']]);
  calls = [];
  await assert.rejects(getConfig(), err => err.status === 401 && err.code === 'wrong_token');
  assert.equal(calls.length, 1, 'the same secret is not tried twice');
});

test('the secret is in no error', async () => {
  window.electronAPI = { getApiInfo: async () => ({ url: 'http://127.0.0.1:4001', token: 'hush' }) };
  globalThis.fetch = async () => { throw new TypeError('Failed to fetch'); };
  await assert.rejects(getConfig(), err => err.status === 0 && !JSON.stringify([err.message, err]).includes('hush'));
});

test('a file service that hangs counts as not running, by the one request that is always answered at once', async () => {
  const real = AbortSignal.timeout;
  const answers = [];
  const stop = onAnswer(answered => answers.push(answered));
  AbortSignal.timeout = ms => { assert.equal(ms, SILENT_MS); return real.call(AbortSignal, 20); };
  globalThis.fetch = (url, opts) => {
    calls.push(opts);
    return new Promise((_, reject) => { opts.signal?.addEventListener('abort', () => reject(opts.signal.reason)); });
  };
  try {
    const keepsNodeRunning = setTimeout(() => {}, 2000);
    await assert.rejects(getJob(), err => err instanceof ApiError && err.status === 0);
    clearTimeout(keepsNodeRunning);
    assert.deepEqual(answers, [false]);
    // Moving files can take hours, so its request is never given up
    void runPlan('p1');
    await new Promise(resolve => setTimeout(resolve, 50));
    assert.equal(calls.at(-1).signal, undefined);
    assert.deepEqual(answers, [false]);
  } finally {
    stop();
    AbortSignal.timeout = real;
  }
});

test('a request that went down with the old file service says so, and does not call the new one down', async () => {
  let token = 'old';
  window.electronAPI = { getApiInfo: async () => ({ url: 'http://127.0.0.1:1', token }) };
  const answers = [];
  const stop = onAnswer(answered => answers.push(answered));
  globalThis.fetch = async () => { token = 'new'; throw new TypeError('Failed to fetch'); };
  await assert.rejects(getConfig(), err => err.status === 0 && err.code === 'restarted' && planStopped(err));
  assert.deepEqual(answers, []);
  globalThis.fetch = async () => { throw new TypeError('Failed to fetch'); };
  await assert.rejects(getConfig(), err => err.status === 0 && err.code === null && !planStopped(err));
  assert.deepEqual(answers, [false]);
  stop();
});

test('the job is read, and Stop names the job it means', async () => {
  reply = { running: true, id: 'j1', kind: 'organize', current: 3, total: 9, file: 'C:\\a.pdf', cancelled: false };
  assert.deepEqual(await getJob(), reply);
  reply = { cancelled: true };
  assert.deepEqual(await cancelJob('j1'), { cancelled: true });
  assert.deepEqual(calls.map(c => [c.url.slice(22), c.method, c.body]), [
    ['/api/job', undefined, undefined],
    ['/api/job/cancel', 'POST', '{"id":"j1"}'],
  ]);
});
