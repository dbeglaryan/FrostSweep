// Run with: npm test
// "from example.com" on the rows of the plan. The file service reads each file it is asked about, so
// only rows on screen may be asked for, at most 200 in one call, and an answer that comes late or
// never must change nothing. A small stand-in for the browser's observer says which rows are on screen.
import test from 'node:test';
import assert from 'node:assert/strict';
import { ASK_DELAY_MS, createOrigins } from '../src/lib/origins.ts';

const settle = async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); };

/** An Origins with rows that can be put on screen, and calls that are answered by hand. */
function screen(t) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const observers = [];
  globalThis.IntersectionObserver = class {
    constructor(callback) { this.callback = callback; this.rows = new Set(); observers.push(this); }
    observe(row) { this.rows.add(row); }
    unobserve(row) { this.rows.delete(row); }
    disconnect() { this.rows.clear(); }
  };
  t.after(() => { delete globalThis.IntersectionObserver; });
  const calls = [];
  const origins = createOrigins(sources => new Promise((resolve, reject) => {
    calls.push({
      sources, fail: reject,
      answer: (site = 'example.com') => resolve({
        plan_id: 'p', items: sources.map(source => ({ source, origin_domain: site })), not_in_plan: [],
      }),
    });
  }));
  const show = (rows, isIntersecting = true) =>
    observers.at(-1).callback(rows.filter(r => observers.at(-1).rows.has(r)).map(target => ({ target, isIntersecting })));
  return { origins, calls, show, wait: async () => { t.mock.timers.tick(ASK_DELAY_MS); await settle(); } };
}
const rows = (origins, n) => Array.from({ length: n }, (_, i) => {
  const row = { i };
  row.gone = origins.watch(row, `f${i}`);
  return row;
});

test('only rows on screen are asked about, each once', async t => {
  const { origins, calls, show, wait } = screen(t);
  origins.start();
  const all = rows(origins, 50);
  await wait();
  assert.equal(calls.length, 0, 'a row that is on the page but not on screen is not read');
  show(all.slice(0, 10));
  // Rows that scroll past at once are not worth reading a file for
  show(all.slice(0, 5), false);
  // Nor is a row whose group closed
  all[5].gone();
  await wait();
  assert.deepEqual(calls.map(c => c.sources), [['f6', 'f7', 'f8', 'f9']]);
  let heard = 0;
  origins.subscribe(() => { heard += 1; });
  calls[0].answer();
  await settle();
  assert.equal(origins.siteOf('f6'), 'example.com');
  assert.equal(origins.siteOf('f0'), null);
  assert.equal(heard, 1);
  show(all.slice(6, 12));
  await wait();
  assert.deepEqual(calls[1].sources, ['f10', 'f11'], 'a row that comes back is not asked about again');
});

test('at most 200 files a call, and one call at a time', async t => {
  const { origins, calls, show, wait } = screen(t);
  origins.start();
  show(rows(origins, 450));
  await wait();
  await wait();
  assert.deepEqual(calls.map(c => c.sources.length), [200]);
  calls[0].answer();
  await settle();
  await wait();
  calls[1].answer();
  await settle();
  await wait();
  assert.deepEqual(calls.map(c => c.sources.length), [200, 200, 50]);
  assert.equal(new Set(calls.flatMap(c => c.sources)).size, 450);
});

test('a file with no site says nothing', async t => {
  const { origins, calls, show, wait } = screen(t);
  origins.start();
  show(rows(origins, 3));
  await wait();
  let heard = 0;
  origins.subscribe(() => { heard += 1; });
  calls[0].answer(null);
  await settle();
  assert.equal(origins.siteOf('f0'), null);
  assert.equal(heard, 0);
});

test('an answer after the plan closed is left out, and nothing more is asked', async t => {
  const { origins, calls, show, wait } = screen(t);
  origins.start();
  const all = rows(origins, 20);
  show(all.slice(0, 10));
  await wait();
  origins.stop();
  calls[0].answer();
  await settle();
  await wait();
  assert.equal(origins.siteOf('f0'), null);
  assert.equal(calls.length, 1);
});

test('a plan that is out of date, or a file service that cannot say, is not asked again and not told', async t => {
  const { origins, calls, show, wait } = screen(t);
  origins.start();
  const all = rows(origins, 20);
  show(all.slice(0, 10));
  await wait();
  // An unhandled rejection would fail this test
  calls[0].fail(new Error('409: This plan is out of date.'));
  await settle();
  show(all);
  await wait();
  assert.equal(calls.length, 1);
  assert.equal(origins.siteOf('f0'), null);
});
