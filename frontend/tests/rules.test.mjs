// Run with: npm test
// The Rules page without React: what a change is, what stops a save, and the words beside a rule.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ApiError } from '../src/api/client.ts';
import { describeError, ruleFieldProblems } from '../src/lib/errors.ts';
import {
  addDraft, afterReading, changedDrafts, cleanType, commitTyped, deleteText, draftsOf, fileNotices, firstProblem, goesTo, isUnreadable, newNotices, prepareSave,
  protectedExamples, readMoveUnknown, readWords, renamedLeftOut, savedName, savedRulesText, saveMoveUnknown, sendRules, toCategories, typesChange, typesLine, unmatchedFolder,
  unsavedLine, warningLines,
} from '../src/lib/rules.ts';

const SAVED = [
  { name: 'images', extensions: ['.jpg', '.png'], destination: 'C:\\in\\Images' },
  { name: 'other_files', extensions: ['.psd'], destination: 'C:\\in\\Other' },
  { name: 'setup_files', extensions: ['.exe'], destination: 'D:\\Setup' },
];
const change = (drafts, id, patch) => drafts.map(d => (d.id === id ? { ...d, ...patch } : d));

test('nothing is changed at first, Other Files comes last, and a save sends every rule back as it was', () => {
  const drafts = draftsOf(SAVED);
  assert.deepEqual(drafts.map(d => d.name), ['Images', 'Setup Files', 'Other Files']);
  assert.deepEqual(changedDrafts(drafts, SAVED), []);
  const { rules, problems } = prepareSave(drafts);
  assert.equal(problems.size, 0);
  assert.deepEqual([...rules].sort((a, b) => a.name.localeCompare(b.name)), [...SAVED].sort((a, b) => a.name.localeCompare(b.name)));
});

test('Other Files is sent back whatever else changed, or the file service would give it its first folder again', () => {
  const { drafts, id } = addDraft(draftsOf(SAVED), 1);
  const { rules } = prepareSave(change(change(drafts, id, { name: '3D Models', extensions: ['.obj'] }), 'images', { name: 'Photos' }));
  assert.deepEqual(rules.map(r => r.name), ['photos', 'setup_files', '3d_models', 'other_files']);
  assert.deepEqual(rules.at(-1), SAVED[1]);
});

test('each kind of change counts, also a file type that is typed and not added yet', () => {
  for (const patch of [{ name: 'Photos' }, { destination: 'D:\\x' }, { extensions: ['.jpg'] }, { typed: '.gif' }]) {
    assert.equal(changedDrafts(change(draftsOf(SAVED), 'images', patch), SAVED).length, 1, JSON.stringify(patch));
  }
  // An empty new rule is no change, and is not saved.
  const { drafts, id } = addDraft(draftsOf(SAVED), 1);
  assert.deepEqual(changedDrafts(drafts, SAVED), []);
  assert.equal(prepareSave(drafts).rules.length, 3);
  assert.equal(changedDrafts(change(drafts, id, { typed: '.obj' }), SAVED).length, 1);
});

test('a name saved by hand with capital letters is sent back untouched', () => {
  const hand = [{ name: 'My Things', extensions: [], destination: 'D:\\a' }];
  assert.deepEqual(changedDrafts(draftsOf(hand), hand), []);
  assert.equal(prepareSave(draftsOf(hand)).rules[0].name, 'My Things');
});

test('a file type starts with a dot and can be a type', () => {
  assert.equal(cleanType('.OPUS'), '.opus');
  assert.equal(cleanType('*.opus'), '.opus');
  assert.equal(cleanType('.tar.gz'), '.tar.gz');
  assert.equal(cleanType('.op\u200bus'), '.opus', 'marks nobody sees are left out');
  for (const bad of ['opus', '.', '..', '', '.a/b', '.a b', '.a?', '.pdf.', '..pdf']) assert.equal(cleanType(bad), null, bad);
});

test('Enter adds what can be added, and the rest stays in the field with the reason', () => {
  const drafts = change(draftsOf(SAVED), 'images', { typed: '.GIF, .exe a.webp .jpg' });
  const { draft, problem } = commitTyped(drafts[0], drafts);
  assert.deepEqual(draft.extensions, ['.jpg', '.png', '.gif'], 'its own type is not added twice');
  assert.equal(draft.typed, '.exe a.webp');
  assert.equal(problem, '.exe is already in the Setup Files rule.');
  const bad = commitTyped({ ...drafts[0], typed: 'report.pdf' }, drafts);
  assert.equal(bad.problem, 'Type a file type, such as .opus.');
  // A plain word can only mean the type, as in the options of Tidy
  const plain = commitTyped({ ...drafts[0], typed: 'pdf TORRENT 7z' }, drafts);
  assert.deepEqual([plain.draft.extensions.slice(2), plain.draft.typed, plain.problem], [['.pdf', '.torrent', '.7z'], '', null]);
  assert.equal(commitTyped({ ...drafts[0], typed: 'exe' }, drafts).problem, '.exe is already in the Setup Files rule.');
  // Once the other rule has let go of the type, it can be added.
  const freed = change(drafts, 'setup_files', { extensions: [] });
  assert.equal(commitTyped({ ...freed[0], typed: '.exe' }, freed).problem, null);
});

test('a bad file type, no name or a name twice stops the save at that field', () => {
  const at = drafts => { const r = prepareSave(drafts); return [firstProblem(r.drafts, r.problems), r.problems]; };
  const start = draftsOf(SAVED);
  assert.deepEqual(at(change(start, 'images', { typed: 'a.opus' }))[0], { id: 'images', field: 'types' });
  assert.deepEqual(prepareSave(change(start, 'images', { typed: '.gif' })).rules[0].extensions, ['.jpg', '.png', '.gif'],
    'what is typed and fine is saved, not lost');
  const [first, problems] = at(change(start, 'images', { name: ' ' }));
  assert.deepEqual(first, { id: 'images', field: 'name' });
  assert.equal(problems.get('images').name, 'Give the rule a name.');
  // The rule that was given the name has the message, not the one that had it.
  const [, twice] = at(change(start, 'setup_files', { name: 'images' }));
  assert.deepEqual([...twice], [['setup_files', { name: 'There is already a rule called "Images".' }]]);
  // Two rules can change places.
  assert.equal(at(change(change(start, 'images', { name: 'Setup Files' }), 'setup_files', { name: 'Images' }))[0], null);
});

test('what the file service refuses shows at the field of the rule it names', () => {
  const refused = (code, message) => ruleFieldProblems(new ApiError(400, message, code));
  const system = "The destination of 'Setup Files' must not be in a system, program or app data folder. 'C:\\Windows' is in one.";
  assert.deepEqual(refused('bad_destination', `${system} The destination of 'Images' must be a full path. 'x' is not one.`), [
    { rule: 'Setup Files', field: 'folder', text: 'A rule cannot send files to a system folder.' },
    { rule: 'Images', field: 'folder', text: 'Type a full path, or choose a folder.' },
  ]);
  assert.equal(refused('bad_destination', "Windows reads the destination of 'Images' as another name: D:\\a.. Choose another folder.")[0].text,
    'Windows reads this folder as another name. Choose another one.');
  assert.deepEqual(refused('bad_category_name', "'A/B' cannot be used as a category name. A name cannot hold /, \\ or :, or be only dots."),
    [{ rule: 'A/B', field: 'name', text: '"A/B" cannot be used as a rule name.' }]);
  assert.equal(refused('internal_error', system), null);
  assert.equal(ruleFieldProblems(new ApiError(409, 'busy', 'busy')), null);
  // A delete that did not work never offers to save instead.
  assert.equal(describeError(new ApiError(500, 'x', 'internal_error'), { doing: 'delete-rule' }).action, null);
});

test('a type in two rules says which rule wins, beside both, until the page puts it right', () => {
  const saved = [
    { name: 'letters', extensions: ['.pdf', '.txt'], destination: 'D:\\l' },
    { name: 'documents', extensions: ['.PDF', '.txt', '.js.map.gz'], destination: 'D:\\d' },
  ];
  const drafts = draftsOf(saved);
  const row = (code, extension, categories) => ({ code, extension, categories, detail: '' });
  const warnings = [
    row('overlap', '.pdf', ['letters', 'documents']), row('overlap', '.txt', ['letters', 'documents']),
    row('never_matches', '.js.map.gz', ['documents']), row('something_new', '.pdf', ['letters']),
  ];
  const both = '.pdf and .txt are in the Letters and Documents rules. These files go to Letters, because it comes first. Keep each in one rule.';
  assert.deepEqual(warningLines(drafts[0], warnings, drafts), [both]);
  assert.deepEqual(warningLines(drafts[1], warnings, drafts),
    [both, '.js.map.gz can never match a file. FrostSweep reads only the last two parts of a name, as in .tar.gz.']);
  const fixed = change(drafts, 'letters', { extensions: ['.txt'] });
  assert.match(warningLines(fixed[1], warnings, fixed)[0], /^\.txt is in the Letters and Documents rules\..* Keep it in one rule\.$/);
});

test('the words of a row', () => {
  const [images, setup, other] = draftsOf(SAVED);
  const line = w => `${w.before}${w.path ?? ''}${w.after ?? ''}`;
  assert.equal(line(goesTo(images, 'C:\\in')), 'Goes to in\\Images');
  assert.equal(line(goesTo(images, '')), 'Goes to C:\\in\\Images');
  assert.equal(line(goesTo({ ...images, destination: '/home/me/Images' }, '')), 'Goes to /home/me/Images');
  assert.equal(line(goesTo(setup, 'C:\\in')), 'Goes to D:\\Setup');
  assert.equal(line(goesTo(other, 'C:\\in')), 'Goes to in\\Other, in a folder for each file type');
  assert.equal(line(goesTo({ ...images, destination: ' ' }, 'C:\\in')), 'Goes to a folder in Downloads');
  assert.equal(goesTo(other, 'C:\\in').path, 'in\\Other', 'the path alone, for the font of paths');
  const many = ['.a', '.b', '.c', '.d', '.e', '.f', '.g', '.h', '.i'];
  assert.equal(typesLine(many), '.a, .b, .c, .d, .e, .f, .g and 2 more');
  assert.equal(typesLine(many.slice(0, 7)), '.a, .b, .c, .d, .e, .f and .g');
  assert.match(protectedExamples('win32'), /C:\\Windows/);
  assert.match(protectedExamples('darwin'), /\/Applications/);
});

const FILE = code => ({ code, extension: '', categories: [], detail: `What happened: ${code}.` });

test('each thing that can be wrong with the settings file has a notice, with the words of the file service', () => {
  const engine = readFileSync(new URL('../../backend/main.py', import.meta.url), 'utf8');
  const codes = [...engine.matchAll(/_file_warning\('(\w+)'/g)].map(m => m[1]);
  assert.deepEqual([...codes].sort(), ['settings_damaged', 'settings_kept', 'settings_unreadable']);
  const type = { code: 'overlap', extension: '.jpg', categories: ['images', 'setup_files'], detail: 'About a type.' };
  const all = [...codes.map(FILE), type, FILE('constructor')];
  assert.deepEqual(fileNotices(all).map(n => n.code), codes);
  assert.deepEqual(fileNotices(all).map(n => n.text), codes.map(c => `What happened: ${c}.`));
  assert.equal(new Set(fileNotices(all).map(n => n.title)).size, 3);
  assert.deepEqual(warningLines(draftsOf(SAVED)[0], codes.map(FILE), draftsOf(SAVED)), [], 'it is about no rule');
  assert.ok(isUnreadable(all) && !isUnreadable([FILE('settings_damaged'), type]));
  // Try again that did not help says so
  assert.equal(fileNotices([FILE('settings_unreadable')], 'tried')[0].title, 'The settings file still cannot be read.');
  assert.deepEqual(fileNotices([FILE('settings_damaged')], 'tried'), fileNotices([FILE('settings_damaged')]));
  // Once it was read, "cannot be read" is no longer true, but the page still shows other rules
  assert.deepEqual(fileNotices([FILE('settings_unreadable')], 'apart').map(n => n.code), ['other_rules']);
});

const reply = (rules, ...warnings) => ({
  categories: rules.map(r => r.name), warnings,
  config: Object.fromEntries(rules.flatMap(r => [[r.name, r.extensions], [`${r.name}_location`, r.destination]])),
});

test('rules that are read again never take the place of changes without asking', () => {
  assert.deepEqual(toCategories(reply(SAVED)), SAVED);
  const own = [{ ...SAVED[0], destination: 'D:\\Photos' }, ...SAVED.slice(1)];
  const unread = FILE('settings_unreadable');
  assert.equal(afterReading(reply(own), SAVED, false), 'replace');
  assert.equal(afterReading(reply(own), SAVED, true), 'ask');
  // The changes were made to these very rules, so they still fit
  for (const dirty of [false, true]) assert.equal(afterReading(reply(SAVED), SAVED, dirty), 'same');
  // Nothing to give the changes up for yet
  assert.equal(afterReading(reply(own, unread), SAVED, true), 'keep');
  assert.equal(afterReading(reply(own, unread), SAVED, false), 'replace');
  assert.equal(afterReading(reply(own, FILE('settings_damaged')), SAVED, true), 'keep');
});

// A file service as the page sees it: it reads its file when it starts, and once more when it is asked
// for the rules after it could not. It keeps no copy, as one that started again since does not know
// that the page shows the default rules.
class Service {
  file = OWN; held = false; writes = 0;
  constructor() { this.start(); }
  start() { this.unread = this.held; this.rules = this.held ? SAVED : this.file; }
  reply() { return reply(this.rules, ...(this.unread ? [FILE('settings_unreadable')] : [])); }
  async get() { if (this.unread) this.start(); return this.reply(); }
  async put(rules) {
    this.writes += 1;
    if (this.unread) throw new ApiError(500, 'x', 'settings_not_saved', 'other');
    this.file = this.rules = rules;
    return this.reply();
  }
}
const OWN = [{ ...SAVED[0], destination: 'D:\\Own photos' }, ...SAVED.slice(1)];

test('a save made from the default rules never takes the place of the saved ones without asking', async () => {
  const service = new Service();
  service.held = true;
  service.start();
  const page = toCategories(await service.get());
  const changed = [{ ...page[0], destination: 'D:\\New' }, ...page.slice(1)];
  const seen = [];
  const send = (dirty = true) => sendRules({
    first: true, saved: page, dirty, read: () => service.get(), write: () => service.put(changed), onRead: cfg => seen.push(cfg),
  });
  // Still held: refused, with the reason, and nothing is sent
  await assert.rejects(send(), e => e.code === 'settings_not_saved' && e.writeCause === 'other');
  assert.equal(seen.length, 1);
  // The file is free, and the file service starts again between the load and the save
  service.held = false;
  service.start();
  for (const dirty of [true, false]) {
    const answer = await send(dirty);
    assert.equal(answer.sent, false);
    assert.deepEqual(toCategories(answer.cfg), OWN);
  }
  assert.equal(service.writes, 0);
  assert.deepEqual(service.file, OWN);
  // Rules that are the same as on the page: the change was made to these very rules
  service.file = page;
  service.start();
  assert.equal((await send()).sent, true);
  assert.deepEqual(service.file, changed);
});

test('what is said after reading again is what was found', () => {
  const unread = [FILE('settings_unreadable')];
  const words = (before, replaced, ...now) => readWords(before, reply(SAVED, ...now), replaced);
  assert.equal(words(unread, true).text, 'Your saved rules are in use again.');
  assert.equal(words(unread, false).text, 'The settings file can be read again.');
  for (const replaced of [true, false]) {
    assert.deepEqual(words(unread, replaced, FILE('settings_damaged')),
      { text: 'Your saved rules were damaged. What happened: settings_damaged.', noticed: true });
  }
  // A new file service that cannot read the file says so, and one that is the same says nothing
  assert.match(words([], true, ...unread).text, /^Your own rules are not in use\./);
  assert.equal(words(unread, false, ...unread).text, '');
  assert.equal(words([], false).text, '');
  assert.equal(words([], true).text, 'Your saved rules changed. The page shows them now.');
  assert.deepEqual(newNotices(unread, [...unread, FILE('settings_kept')]).map(n => n.code), ['settings_kept']);
});

test('the question about the saved rules says what a save would do', () => {
  const drafts = [{ ...draftsOf(SAVED)[0], destination: 'D:\\New' }];
  assert.match(savedRulesText(true, drafts, false), /^The settings file can be read again\. Your changes to the Images rule are not saved yet\./);
  assert.doesNotMatch(savedRulesText(true, drafts, false), /take the place of/);
  assert.match(savedRulesText(false, drafts, true), /^Your saved rules are not the ones on this page\..* they take the place of all your saved rules\.$/);
});

test('the questions name the rule and say what happens to its files', () => {
  const drafts = draftsOf(SAVED);
  assert.equal(deleteText(drafts[0], drafts, SAVED, false, 'C:\\in'),
    'Images files will stay where they are the next time you tidy. Files that already moved are not touched.');
  assert.match(deleteText(drafts[0], drafts, SAVED, true, 'C:\\in'), /^Images files will go to a folder called Other the next time /);
  // Not the name that is typed and not saved: the question is about the saved rule.
  const renamed = { ...drafts[0], name: 'Photos' };
  assert.equal(savedName(renamed), 'Images');
  assert.match(deleteText(renamed, drafts, SAVED, false, ''), /^Images files /);
  const shared = change(drafts, 'setup_files', { extensions: ['.jpg'] });
  assert.match(deleteText(shared[0], shared, SAVED, false, ''), /another rule lists go by that rule/);
  assert.equal(unsavedLine([{ ...drafts[0], name: 'Photos' }]), 'Your changes to the Images rule are not saved yet.');
  assert.equal(unsavedLine(drafts), 'Your changes to 3 rules are not saved yet.');
});

test('files that fit no rule go to the saved folder of Other Files, and the words name it', () => {
  const to = (destination, folder = 'C:\\in') => unmatchedFolder([SAVED[0], { ...SAVED[1], destination }], folder);
  for (const usual of ['C:\\in\\Other', '/home/me/Downloads/Other/', '']) assert.equal(to(usual), 'a folder called Other', usual);
  assert.equal(to('D:\\Misc'), 'D:\\Misc');
  assert.equal(to('D:\\Misc', ''), 'D:\\Misc');
  assert.equal(to('C:\\in\\Rest'), 'in\\Rest');
  const saved = [SAVED[0], { ...SAVED[1], destination: 'D:\\Misc' }];
  // A folder that is typed and not saved does not count: only the delete is saved.
  const drafts = change(draftsOf(saved), 'other_files', { destination: 'E:\\Later' });
  assert.match(deleteText(drafts[0], drafts, saved, true, 'C:\\in'),
    /^Images files will go to D:\\Misc, in a folder for each file type, the next time you tidy, because /);
});

test('a rule can have the name of something every object has', () => {
  const saved = [...SAVED, ...['constructor', '__proto__'].map(name => ({ name, extensions: [], destination: '' }))];
  const drafts = draftsOf(saved);
  const ready = prepareSave(drafts);
  assert.equal(firstProblem(ready.drafts, ready.problems), null);
  const twice = prepareSave(change(drafts, '__proto__', { name: 'Images' }));
  assert.deepEqual(firstProblem(twice.drafts, twice.problems), { id: '__proto__', field: 'name' });
});

test('what was added to a rule or removed from it is said, and nothing when nothing was', () => {
  assert.equal(typesChange(['.a'], ['.a', '.b', '.c']), 'Added .b and .c.');
  assert.equal(typesChange(['.a', '.b'], ['.a']), 'Removed .b.');
  assert.equal(typesChange(['.a'], ['.a']), '');
});

test('a rule that is not ticked stays unticked under its new name', () => {
  assert.deepEqual(renamedLeftOut(['images', 'gone'], change(draftsOf(SAVED), 'images', { name: 'Photos' })), ['photos', 'gone']);
});

test('files that fit no rule stay unless the person chose otherwise, and the choice is kept', () => {
  const kept = new Map();
  const storage = { getItem: k => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, v) };
  assert.equal(readMoveUnknown(storage), false);
  saveMoveUnknown(true, storage);
  assert.equal(readMoveUnknown(storage), true);
  saveMoveUnknown(false, storage);
  assert.equal(readMoveUnknown(storage), false);
  const blocked = { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); } };
  assert.equal(readMoveUnknown(blocked), false);
  assert.doesNotThrow(() => saveMoveUnknown(true, blocked));
});
