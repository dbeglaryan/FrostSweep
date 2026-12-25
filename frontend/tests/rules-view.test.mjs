// Run with: npm test
// The Rules page as it reaches the page: Vite reads the components and React writes them as text,
// so this needs no browser.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';
import { draftsOf } from '../src/lib/rules.ts';

const load = {};
let vite;
before(async () => {
  vite = await createServer({
    root: fileURLToPath(new URL('..', import.meta.url)), appType: 'custom', logLevel: 'error',
    // A cache of its own: the test files run at the same time, and would replace each other's
    cacheDir: 'node_modules/.vite/test-rules-view',
    server: { middlewareMode: true, hmr: false, ws: false, watch: null }, optimizeDeps: { noDiscovery: true },
  });
  load.RulesView = (await vite.ssrLoadModule('/src/views/RulesView.tsx')).default;
  load.OptionsPanel = (await vite.ssrLoadModule('/src/components/tidy/OptionsPanel.tsx')).default;
  load.ConfirmDialog = (await vite.ssrLoadModule('/src/components/ConfirmDialog.tsx')).default;
});
after(() => vite?.close());

const source = path => readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8');

const SAVED = [
  { name: 'images', extensions: ['.jpg', '.png'], destination: 'C:\\in\\Images' },
  { name: 'installers', extensions: ['.exe'], destination: 'C:\\in\\Installers' },
  { name: 'other_files', extensions: [], destination: 'C:\\in\\Other' },
];
const draw = (over = {}) => renderToStaticMarkup(createElement(load.RulesView, {
  notice: null, status: null, platform: 'win32', mac: false, locked: false, ready: true, dirty: false, folder: 'C:\\in',
  rules: draftsOf(SAVED), saved: SAVED, warnings: [], editing: null, problems: new Map(), tries: 0, moveUnknown: false,
  onMoveUnknown() {}, onEdit() {}, onClose() {}, onChange() {}, onAddTypes() {}, onChooseFolder() {}, onAdd() {},
  onDelete() {}, onDiscard() {}, onSave() {}, ...over,
}));

test('a row per rule, each with an Edit button of its own name, and no field until one is edited', () => {
  const html = draw();
  for (const name of ['Images', 'Installers', 'Other Files']) assert.ok(html.includes(`aria-label="Edit the ${name} rule"`), name);
  assert.match(html, /Goes to <span class="fr-path break-all">in\\Images<\/span>/, 'only the path is in the font for paths');
  assert.doesNotMatch(html, /Delete rule|<input(?![^>]*type="radio")|Save rules/);
  assert.match(html, /report_1\.pdf/, 'the number the engine adds to a name');
  assert.equal((html.match(/<b>/g) ?? []).length, 7, 'the seven things that are always left alone');
});

test('the rule being edited has its fields, each with its message, and a button to remove each type', () => {
  const html = draw({
    editing: 'images', dirty: true, problems: new Map([['images', { folder: 'A rule cannot send files to a system folder.' }]]),
  });
  for (const type of ['.jpg', '.png']) assert.ok(html.includes(`aria-label="Remove ${type}"`), type);
  const folder = /<input id="rule-folder-images"[^>]*>/.exec(html)[0];
  assert.match(folder, /aria-invalid="true"/);
  const [problem] = /aria-describedby="([^"]*)"/.exec(folder)[1].split(' ');
  assert.match(html, new RegExp(`<p id="${problem}" role="alert" class="fr-hint fr-hint-error"><svg.*?</svg> A rule cannot send files to a system folder\\.</p>`));
  for (const field of ['name', 'folder', 'types']) assert.ok(html.includes(`<label class="fr-label" for="rule-${field}-images">`), field);
  assert.match(html, /Delete rule/);
  assert.match(html, /You have unsaved changes\./);
  assert.match(html, /aria-keyshortcuts="Control\+S"[^>]*>Save rules/);
});

test('every refused save is read out, also the same one again while the focus is in the field', () => {
  const html = draw({
    editing: 'images', problems: new Map([['images', { name: 'No name.', folder: 'No folder.', types: 'No type.' }]]),
  });
  for (const words of ['No name.', 'No folder.', 'No type.']) assert.match(html, new RegExp(`<p [^>]*role="alert"[^>]*><svg.*?</svg> ${words}</p>`));
  // A new key makes a new element, which is what a screen reader reads out.
  const row = source('components/rules/RuleRow.tsx');
  assert.equal(row.split('<p key={p.tries}').length - 1, 2);
  assert.match(source('components/rules/FileTypesField.tsx'), /<p key=\{tries\}/);
  assert.match(source('App.tsx'), /setRuleProblems\(problems\);\s*setRuleTries\(n => n \+ 1\);/);
});

test('the same words twice in a row are read out twice, in the status region that stays on the page', () => {
  assert.match(source('App.tsx'), /<p role="status" className="sr-only"><span key=\{said\?\.id \?\? 0\}>\{status\.spoken\}<\/span><\/p>/);
  // The file types of a rule have a region of their own, there before anything is said.
  assert.match(draw({ editing: 'images' }), /<p role="status" class="sr-only"><span><\/span><\/p>/);
  assert.match(source('components/rules/FileTypesField.tsx'), /<span key=\{said\.n\}>/);
});

test('a rule called Constructor has no message and no number that nobody gave it', () => {
  const saved = [{ name: 'constructor', extensions: [], destination: 'D:\\c' }, ...SAVED];
  const html = draw({ rules: draftsOf(saved), saved, editing: 'constructor' });
  assert.doesNotMatch(html, /fr-hint-error|aria-invalid/);
  const options = renderToStaticMarkup(createElement(load.OptionsPanel, {
    options: { recursive: true, filters: {}, leftOut: ['constructor'], moveUnknown: false }, onChange() {}, rules: saved,
    folder: 'C:\\in', counts: { images: 2 }, locked: false,
  }));
  assert.match(options, /Images<span[^>]*> \(2\)/);
  assert.doesNotMatch(options, /Constructor<span/);
});

test('leaving Rules with changes and deleting a saved rule both ask first', () => {
  const app = source('App.tsx');
  // One function of App.tsx: from its first line to the line that closes it
  const body = name => new RegExp(`\\n  const ${name} = [\\s\\S]*?\\n  \\};`).exec(app)[0];
  assert.match(body('chooseView'),
    /if \(view === 'rules' && next !== 'rules' && dirty\) \{\s*if \(busy === null\) setLeavingFor\(next\);\s*return;\s*\}\s*goTo\(next\);/);
  assert.match(app, /\{leavingFor && dirty && \(\s*<ConfirmDialog/);
  assert.match(body('askDelete'), /\?\.saved != null\) \{ setDeleting\(id\); return; \}/);
  assert.doesNotMatch(body('askDelete'), /deleteRule/);
  assert.equal(app.split('deleteRule(toDelete)').length - 1, 1, 'only the button of the question deletes');
  assert.match(app, /title=\{`Delete the \$\{savedName\(toDelete\)\} rule\?`\}/);
  // Deleting one rule keeps the changes to the others.
  assert.deepEqual(body('deleteRule').match(/setDrafts\(.*/g), ['setDrafts(prev => prev.filter(d => d.id !== rule.id));']);
  assert.match(app, /const handleSaveConfig = \(\) => \{ if \(dirty\) saveRules\(\); \};/);
  assert.match(app, /save: handleSaveConfig,/);
});

test('the rules are read again by Try again, on the way to Rules and with the window, and changes are asked about', () => {
  const app = source('App.tsx');
  const body = name => new RegExp(`\\n  const ${name} = [\\s\\S]*?\\n  \\};`).exec(app)[0];
  // Only the question gives up changes: every other way to show the rules of the reply finds none
  assert.match(body('readRules'), /if \(found === 'ask'\) \{\s*askAbout\(cfg\);/);
  assert.deepEqual(app.match(/.*\bshowRules\(cfg\).*/g).map(l => l.trim()), ["if (found === 'replace') showRules(cfg);"]);
  assert.deepEqual(app.match(/(?:takeRules|showRead)\(cfg, 'replace'.*/g), [
    "showRead(cfg, 'replace', null);",  // the answer to the question
    "showRead(cfg, 'replace', name);",  // only without changes
  ]);
  assert.match(body('deleteRule'), /if \(dirty\) askAbout\(cfg\); else showRead\(cfg, 'replace', name\);/);
  assert.match(app, /const idle = configReady && !loading && !dialogOpen && !serviceDown/);
  assert.match(app, /const mayRead = idle && !dirty && !drafts\.some\(isEmptyDraft\);/);
  assert.match(app, /if \(found === 'ask'\) \{ askAbout\(cfg\); return; \}\s*if \(found === 'same' && /);
  assert.match(app, /useEffect\(\(\) => \{ readQuietly\.current\('view'\); \}, \[view, dirty\]\);/);
  assert.match(app, /window\.addEventListener\('focus', read\)/);
  // A save that was refused goes on with the changes as they are now, not as they were when it was refused
  assert.match(app, /if \(s\.problem\.kind === 'settings'\) \{\s*return \(\) => \{ if \(s\.doing === 'delete-rule'\) readRules\(notDeleted\.current\); else saveRules\('again'\); \};/);
  // Its notice is at the top of the page, so the focus goes there
  assert.match(body('reportNotSaved'), /e\.code === 'settings_not_saved'\) focusInRules\(READ_AGAIN_ID\)/);
  assert.equal(app.split('reportNotSaved(e, ').length - 1, 2);
  // Tidy tells of it too
  assert.match(app, /: view === 'tidy' \? fileNotices\(/);
});

test('while the page can show other rules than the saved ones, nothing is written before those are read', () => {
  const app = source('App.tsx');
  const body = name => new RegExp(`\\n  const ${name} = [\\s\\S]*?\\n  \\};`).exec(app)[0];
  assert.match(app, /const unsure = unreadable \|\| fileState === 'apart';/);
  assert.match(body('askAbout'), /setFileState\('apart'\);/);
  assert.match(body('saveRules'), /first: how === 'again' \|\| \(how === 'first' && unsure\)/);
  assert.match(body('deleteRule'), /first: unsure,/);
  // Every write goes through that, and only the answer to the question leaves the reading out
  assert.deepEqual(app.match(/.*api\.(?:updateConfig|deleteRule)\(.*/g).map(l => /write: \(\) => /.test(l)), [true, true]);
  assert.equal(app.split("saveRules('over')").length - 1, 1);
});

test('a file service that is back is asked for the rules it has now', () => {
  const app = source('App.tsx');
  assert.match(app, /if \(serviceDown\) readBack\.current = true;\s*if \(!mayReadBack \|\| !readBack\.current\) return;\s*readBack\.current = false;\s*readQuietly\.current\('back'\);\s*\}, \[serviceDown, mayReadBack\]\);/);
});

test('what was found in the settings file is read out, also when a look ends right after', () => {
  const app = source('App.tsx');
  assert.match(app, /setSaid\(prev => \(quiet && prev && prev\.view === null \? prev : next\)\);/);
  assert.match(app, /say\(words, view === 'rules' && !noticed \? view : null\);/);
});

test('a rule that is no longer there leaves no question that nobody sees', () => {
  const app = source('App.tsx');
  assert.match(app, /const there = again !== null && cfg\.categories\.includes\(again\);/);
  assert.match(app, /if \(there\) setDeleting\(again\);/);
  assert.doesNotMatch(app, /deleting [!=]== null/);
  assert.match(app, /panel !== null \|\| toDelete !== undefined \|\|/);
});

test('the date fields take no year that the file service refuses', () => {
  const options = renderToStaticMarkup(createElement(load.OptionsPanel, {
    options: { recursive: true, filters: {}, leftOut: [], moveUnknown: false }, onChange() {}, rules: SAVED, folder: 'C:\\in', counts: null, locked: false,
  }));
  const dates = [...options.matchAll(/<input[^>]*type="date"[^>]*>/g)].map(m => [/min="([^"]*)"/.exec(m[0])?.[1], /max="([^"]*)"/.exec(m[0])?.[1]]);
  assert.deepEqual(dates, [['1970-01-01', '9999-12-31'], ['1970-01-01', '9999-12-31']]);
});

test('Other Files can be changed, but not renamed or deleted', () => {
  const html = draw({ editing: 'other_files' });
  assert.match(html, /id="rule-folder-other_files"/);
  assert.doesNotMatch(html, /Delete rule|rule-name-other_files/);
});

test('what the file service points out is beside the rule', () => {
  const rules = [{ ...SAVED[0], extensions: ['.exe'] }, ...SAVED.slice(1)];
  const html = draw({
    rules: draftsOf(rules), saved: rules,
    warnings: [{ code: 'overlap', extension: '.exe', categories: ['images', 'installers'], detail: '' }],
  });
  assert.equal(html.split('These files go to Images, because it comes first.').length - 1, 2, 'beside both rules');
});

test('files that fit no rule are one choice, the same on Rules and in the options', () => {
  const chosen = html => [...html.matchAll(/<input type="radio"[^>]*>/g)].map(m => m[0].includes('checked'));
  const options = moveUnknown => renderToStaticMarkup(createElement(load.OptionsPanel, {
    options: { recursive: true, filters: {}, leftOut: [], moveUnknown }, onChange() {}, rules: SAVED, folder: 'C:\\in', counts: null, locked: false,
  }));
  for (const move of [false, true]) {
    assert.deepEqual(chosen(draw({ moveUnknown: move })), [!move, move]);
    assert.deepEqual(chosen(options(move)), [!move, move]);
  }
  const elsewhere = [...SAVED.slice(0, 2), { ...SAVED[2], destination: 'D:\\Misc' }];
  assert.match(draw(), /Move them to a folder called Other</);
  assert.match(draw({ saved: elsewhere }), /Move them to D:\\Misc</);
  // Both ways to change it keep it on this computer.
  const app = source('App.tsx');
  assert.match(app, /onMoveUnknown=\{moveUnknown => setOptions\(/);
  assert.match(app, /onOptions=\{setOptions\}/);
});

test('a question is an alert dialog named by its title and described by its text, with one red button', () => {
  const html = renderToStaticMarkup(createElement(load.ConfirmDialog, {
    title: 'Delete the Music rule?', text: 'Files stay.', cancel: 'Keep the rule', onCancel() {},
    actions: [{ label: 'Delete rule', look: 'delete', onClick() {} }],
  }));
  const id = name => new RegExp(`${name}="([^"]+)"`).exec(html)[1];
  assert.match(html, /role="alertdialog"/);
  assert.ok(html.includes(`<h2 id="${id('aria-labelledby')}"`));
  assert.ok(html.includes(`<p id="${id('aria-describedby')}"`));
  assert.equal(html.split('fr-button-risk-final').length - 1, 1);
  // The safe button names what is kept, wherever something cannot be undone
  const app = source('App.tsx');
  const asked = app.split('<ConfirmDialog').slice(1).map(part => part.slice(0, part.indexOf('/>')));
  assert.deepEqual(asked.map(part => /cancel="([^"]+)"/.exec(part)[1]), ['Keep the rule', 'Keep editing', 'Keep editing', 'Keep the history']);
});
