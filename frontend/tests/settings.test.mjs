// Run with: npm test
// Settings, About, Keyboard shortcuts, the notice of a file service that stopped, and the page's
// content security policy. Vite reads the components and React writes them as text, so this needs
// no browser.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer as createHttpServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { build, createServer } from 'vite';
import { clearHistory, getServiceVersion } from '../src/api/client.ts';
import { clearedWords, detailsText, runsKept, serviceLine, shownVersion, versionMismatch } from '../src/lib/about.ts';

const root = fileURLToPath(new URL('..', import.meta.url));
let vite;
const parts = {};
before(async () => {
  vite = await createServer({
    root, appType: 'custom', logLevel: 'error',
    // A cache of its own: the test files run at the same time, and would replace each other's
    cacheDir: 'node_modules/.vite/test-settings',
    server: { middlewareMode: true, hmr: false, ws: false, watch: null }, optimizeDeps: { noDiscovery: true },
  });
  for (const [name, path] of Object.entries({
    SettingsView: 'views/SettingsView', AboutDialog: 'components/AboutDialog', ShortcutsDialog: 'components/ShortcutsDialog',
    ServiceNotice: 'components/ServiceNotice',
  })) parts[name] = (await vite.ssrLoadModule(`/src/${path}.tsx`)).default;
});
after(() => vite?.close());

const text = html => html.replace(/<[^>]*>/g, ' ').replace(/&#x27;/g, "'").replace(/\s+/g, ' ').trim();
const buttons = html => [...html.matchAll(/<button([^>]*)>(.*?)<\/button>/g)]
  .map(([, attributes, inside]) => [text(inside) || /aria-label="([^"]*)"/.exec(attributes)[1], !/ disabled=""/.test(attributes)]);
const nothing = () => {};
const draw = (part, props) => renderToStaticMarkup(createElement(parts[part], props));

// ThemeToggle reads the saved choice and the system's name
globalThis.window ??= {};
const settings = over => draw('SettingsView', {
  notice: null, notes: {}, computer: 'this PC', runs: 4, version: '2.0.0', locked: false,
  onClearHistory: nothing, onShortcuts: nothing, onOpenFolder: nothing, onReport: nothing, onAbout: nothing, ...over,
});

test('Settings has a row for each thing, and its button', () => {
  const html = settings();
  assert.match(text(html), /FrostSweep keeps a record of the last 500 runs on this PC, so you can put files back and find where they went\. 4 runs are kept\./);
  assert.match(text(html), /FrostSweep 2\.0\.0\. Works offline\./);
  assert.deepEqual(buttons(html), [
    ['Clear history…', true], ['Show shortcuts', true], ['Open settings folder', true], ['Report a problem', true], ['About FrostSweep', true],
  ]);
  // Three round choices with one name, drawn as tabs: the arrow keys and a screen reader find a choice
  assert.equal(html.match(/<label class="fr-tab"[^>]*><input(?=[^>]* type="radio")(?=[^>]* name="theme")/g).length, 3, 'the appearance has three choices');
  assert.equal(html.match(/data-state="active"/g).length, 1, 'and one of them is picked');
  assert.match(html, /<div role="group" aria-labelledby="([^"]+)"[^>]*><div id="\1">Appearance<\/div>/);
});

test('Clear history cannot be pressed with nothing to clear, before the runs are read, or while something runs', () => {
  for (const over of [{ runs: 0 }, { runs: null }, { locked: true }]) {
    assert.deepEqual(buttons(settings(over))[0], ['Clear history…', false], JSON.stringify(over));
  }
  assert.deepEqual([0, 1, 1204].map(n => runsKept(n, 'en-US')), ['No runs are kept.', '1 run is kept.', '1,204 runs are kept.']);
  assert.doesNotMatch(text(settings({ runs: null })), /kept\./);
});

test('what came of a button is said in its own row, after the button', () => {
  const words = 'FrostSweep could not open your browser.';
  const rows = settings({ notes: { report: words } }).split('<li class="fr-setting">').filter(row => row.includes(words));
  assert.equal(rows.length, 1, 'once on the page');
  assert.match(text(rows[0]), /^Report a problem Opens the project page in your browser\. Report a problem FrostSweep could not open your browser\.$/);
});

test('a browser has no button that only the desktop app can do', () => {
  assert.deepEqual(buttons(settings({ onOpenFolder: null, onReport: null })).map(([name]) => name),
    ['Clear history…', 'Show shortcuts', 'About FrostSweep']);
  assert.deepEqual(buttons(draw('ServiceNotice', { state: null, onRestart: null })), []);
});

test('what clearing the history did, also when a record had to stay', () => {
  assert.equal(clearedWords(4, 0), 'Cleared the history of 4 runs.');
  assert.match(clearedWords(3, 1), /^Cleared the history of 3 runs\. FrostSweep keeps the record of 1 run,/);
  assert.match(clearedWords(0, 2), /^The history was not cleared\. FrostSweep keeps the record of 2 runs,/);
});

const same = { app: '2.0.0', service: '2.0.0', system: 'Windows 11 Home 10.0.26100 (x64)' };

test('About names both versions and says when they differ', () => {
  assert.equal(versionMismatch(same), null);
  assert.equal(serviceLine(same), '2.0.0, matches the app');
  assert.equal(serviceLine({ ...same, service: '1.9.0' }), 'The file service is a different version (1.9.0).');
  // Nothing to compare: it does not answer, or a browser shows the page
  for (const info of [{ ...same, service: null }, { ...same, app: null }]) assert.equal(versionMismatch(info), null);
  assert.equal(serviceLine({ ...same, service: null }), 'Not running');
  assert.equal(shownVersion({ ...same, app: null }), '2.0.0');
  const html = draw('AboutDialog', { info: { ...same, service: '1.9.0' }, computer: 'this PC', onSource: async () => true, onClose: nothing });
  assert.match(text(html), /App 2\.0\.0 File service The file service is a different version \(1\.9\.0\)\. Reinstall FrostSweep to fix this\. Privacy Works offline\. Your files and their names never leave this PC\./);
  assert.deepEqual(buttons(html).map(([name]) => name), ['Close', 'Copy details', 'Source code', 'Close']);
});

test('Copy details holds the two versions and the system, and nothing else', () => {
  assert.equal(detailsText({ ...same, folder: 'C:\\Users\\sam' }),
    'FrostSweep 2.0.0\nFile service 2.0.0\nSystem Windows 11 Home 10.0.26100 (x64)');
});

test('the shortcuts dialog is a table of keys, and Close closes it', () => {
  const html = draw('ShortcutsDialog', { mac: false, menuBar: true, onClose: nothing });
  assert.match(html, /<th scope="row"><kbd class="fr-key">F1<\/kbd><\/th><td>Keyboard shortcuts<\/td>/);
  assert.deepEqual(buttons(html).map(([name]) => name), ['Close', 'Close']);
});

test('the notice of a file service that stopped offers to restart it', () => {
  const notice = state => draw('ServiceNotice', { state, onRestart: nothing });
  assert.match(text(notice(null)), /^FrostSweep's file service is not running\. Your files are safe\. Restart the file service to continue\. Restart file service$/);
  assert.match(notice('busy'), /aria-busy="true"/);
  assert.deepEqual(buttons(notice('busy')), [['Restarting…', true]], 'it keeps the focus');
  assert.deepEqual(buttons(notice('failed')), [['Restart file service', true]]);
});

test('clearing the history and the version are calls of their own', async () => {
  const calls = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, opts) => {
    calls.push([opts.method ?? 'GET', new URL(url).pathname]);
    return new Response(JSON.stringify(url.endsWith('/health') ? { status: 'ok', version: '2.0.0' } : { forgotten: 4, kept: 0 }));
  };
  try {
    assert.equal(await getServiceVersion(), '2.0.0');
    assert.deepEqual(await clearHistory(), { forgotten: 4, kept: 0 });
    globalThis.fetch = async () => new Response('{"status":"ok"}');
    assert.equal(await getServiceVersion(), null, 'a file service that names no version');
  } finally {
    globalThis.fetch = realFetch;
  }
  assert.deepEqual(calls, [['GET', '/api/health'], ['DELETE', '/api/history']]);
});

// --- The content security policy ---

const policyOf = html => {
  const content = /<meta http-equiv="Content-Security-Policy" content="([^"]*)">/.exec(html)[1].replace(/&#39;/g, "'");
  return Object.fromEntries(content.split('; ').map(rule => { const [name, ...sources] = rule.split(' '); return [name, sources]; }));
};
const inlineScripts = html => [...html.matchAll(/<script\b([^>]*)>([^]*?)<\/script>/g)].filter(m => !/ src=/.test(m[1])).map(m => m[2]);

test('the built page may load its own files and call this computer, and nothing else', async () => {
  const { output } = await build({ root, logLevel: 'error', build: { write: false } });
  const html = String(output.find(o => o.fileName === 'index.html').source);
  assert.deepEqual(policyOf(html), {
    'default-src': ["'none'"], 'script-src': ["'self'"], 'style-src': ["'self'"], 'img-src': ["'self'"], 'font-src': ["'self'"],
    'connect-src': ['http://127.0.0.1:*'], 'base-uri': ["'none'"], 'form-action': ["'none'"],
  });
  // It is about what comes after it only, so it comes first
  assert.ok(html.indexOf('Content-Security-Policy') < html.search(/<(script|link)\b/));
  assert.deepEqual(inlineScripts(html), []);
  assert.doesNotMatch(html, /\sstyle=|<style|\son[a-z]+=/);
  // Nothing in it would be stopped: each font and drawing is a file of its own beside the styles, not
  // an address from elsewhere and not a data: address
  const styles = output.find(o => o.fileName.endsWith('.css'));
  const css = String(styles.source);
  assert.doesNotMatch(css, /@import/);
  const files = new Set(output.map(o => o.fileName));
  const used = [...css.matchAll(/url\(["']?([^"')]+)["']?\)/g)].map(m => m[1]);
  for (const url of used) {
    const file = new URL(url, `http://page/${styles.fileName}`);
    assert.ok(/^\.?\/?[\w.-]+$/.test(url) && files.has(file.pathname.slice(1)), url);
  }
  for (const name of ['figtree-400', 'figtree-500', 'figtree-600', 'geist-mono-latin', 'sweep-24', 'sweep-32', 'sweep-48', 'sweep-large']) {
    assert.ok(used.some(url => new RegExp(`(^|/)${name}-[\\w-]{8}\\.(woff2|svg|png)$`).test(url)), name);
  }
});

test('in development only the inline scripts that Vite adds may run, by their hashes', async () => {
  // As the page server runs, with a socket for changes on a server that never listens
  const dev = await createServer({
    root, appType: 'custom', logLevel: 'error',
    cacheDir: 'node_modules/.vite/test-settings-dev',
    optimizeDeps: { noDiscovery: true },
    server: { middlewareMode: true, hmr: { server: createHttpServer() }, watch: null },
  });
  const html = await dev.transformIndexHtml('/', readFileSync(new URL('../index.html', import.meta.url), 'utf8'));
  await dev.close();
  const scripts = inlineScripts(html);
  assert.ok(scripts.length > 0, 'the React plugin adds one');
  assert.deepEqual(policyOf(html)['script-src'],
    ["'self'", ...scripts.map(code => `'sha256-${createHash('sha256').update(code).digest('base64')}'`)]);
  assert.ok(!policyOf(html)['script-src'].some(s => /unsafe/.test(s)));
});
