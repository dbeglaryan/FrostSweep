// "Open folder" of the receipt: what the main process passes on to the system, which is only ever a plain
// folder on this computer that a rule sends files to, and never a file. The compiled code runs in plain
// Node, and nothing opens.
const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { openFolder } = require(path.join(__dirname, '..', 'dist', 'open.js'));

let root;
beforeEach(() => { root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'frostsweep-open-'))); });
afterEach(() => { fs.rmSync(root, { recursive: true, force: true }); });

async function ask(folder, rules = [path.join(root, 'Images')], platform = process.platform) {
  const opened = [];
  const answer = await openFolder(folder, platform, async () => rules, async f => { opened.push(f); return ''; });
  return { answer, opened };
}

test('the folder of a rule opens, and one inside it, and nothing else', async () => {
  const images = path.join(root, 'Images');
  fs.mkdirSync(path.join(images, 'zzq'), { recursive: true });
  fs.mkdirSync(path.join(root, 'Images2'));
  fs.writeFileSync(path.join(images, 'run.exe'), 'x');
  assert.deepEqual(await ask(images), { answer: 'opened', opened: [images + path.sep] });
  assert.equal((await ask(path.join(images, 'zzq'))).answer, 'opened');
  for (const [what, folder] of [
    ['a file', path.join(images, 'run.exe')], ['the folder above', root], ['a name that only starts the same', path.join(root, 'Images2')],
    ['not a full path', 'Images'], ['a way back up', `${images}${path.sep}..${path.sep}Images2`], ['a server', '\\\\server\\share'], ['no path', null],
  ]) assert.deepEqual(await ask(folder), { answer: 'cannot', opened: [] }, what);
  assert.deepEqual(await ask(images, []), { answer: 'cannot', opened: [] }, 'no run to undo, so no folder');
  assert.deepEqual(await ask(path.join(images, 'gone')), { answer: 'gone', opened: [] });
});

test('nothing opens when the backend cannot say where the rules send files', async () => {
  fs.mkdirSync(path.join(root, 'Images'));
  const answer = await openFolder(path.join(root, 'Images'), process.platform, async () => { throw new Error('gone'); }, () => assert.fail('opened'));
  assert.equal(answer, 'cannot');
});

test('a rule whose folder goes through a link opens at the end of it, and a link itself never opens', async () => {
  const real = path.join(root, 'real', 'Images');
  fs.mkdirSync(real, { recursive: true });
  fs.symlinkSync(path.join(root, 'real'), path.join(root, 'link'), 'junction');
  const rule = path.join(root, 'link', 'Images');
  assert.equal((await ask(real, [rule])).answer, 'opened');
  assert.deepEqual(await ask(rule, [rule]), { answer: 'cannot', opened: [] });
});

test('a folder that opens as something else is refused, and a server is never touched', async () => {
  const no = async (folder, platform, rule) => assert.equal(await openFolder(
    folder, platform, async () => [rule], () => assert.fail('opened'), async f => { assert.fail(`touched ${f}`); }), 'cannot', folder);
  await no('/home/you/Apps/Game.app', 'darwin', '/home/you/Apps');
  await no('C:\\x\\a.{2559a1f3-21d7-11d4-bdaf-00c04f60b9f0}', 'win32', 'C:\\x');
  await no('C:\\x\\a', 'win32', '\\\\server\\share');
});

test('a folder the system could not open is not said to be open', async () => {
  fs.mkdirSync(path.join(root, 'Images'));
  assert.equal(await openFolder(path.join(root, 'Images'), process.platform, async () => [root], async () => 'Failed to open'), 'cannot');
});
