// Run with: npm test
// What the plan says about each file beside its name and size, what is kept together, and the
// notices about files that leave a synced folder or their drive. Every path and site is made up.
import test from 'node:test';
import assert from 'node:assert/strict';
import { childRows, driveNotice, rowDetails, syncNotices, togetherLine } from '../src/lib/details.ts';
import { moveGroups } from '../src/lib/plan.ts';

const IN = 'C:\\Users\\me\\OneDrive\\Desktop';
const PICTURES = 'C:\\Users\\me\\Pictures';
const move = (name, over = {}, folder = `${IN}\\Images`, category = 'images') => ({
  source: `${IN}\\${name}`, target: `${folder}\\${name}`, category, size: 1, renamed: false, ...over,
});
const lead = (name, kind = 'live_photo') => move(name, { unit: { family: `${IN}\\${name}`, role: 'leader', kind } });
const follow = (name, leader, kind = 'live_photo') => move(name, { unit: { family: `${IN}\\${leader}`, role: 'follower', kind } });
const texts = (over, site) => rowDetails(move('a.jpg', over), site).map(d => d.text);

test('an older file service sends no details, and then none are shown', () => {
  assert.deepEqual(rowDetails(move('report.pdf')), []);
  assert.deepEqual(rowDetails(move('report.pdf', { renamed: true, target: 'C:\\x\\report_1.pdf' })),
    [{ kind: 'renamed', text: 'Name taken. It will be called report_1.pdf' }]);
  // A newer one sends null for what does not apply
  assert.deepEqual(texts({
    how: 'extension', suffix: '.jpg', subfolder: '', folder_renamed: false, compound: null, detected_type: null,
    detected_kind: null, name_type: null, cross_drive: null, leaves_sync: null, unit: null,
  }, null), []);
  assert.equal(togetherLine([move('a.jpg')]), '');
  assert.deepEqual(syncNotices({ folder: IN, items: [move('a.jpg')] }, 'plan'), []);
  assert.equal(driveNotice(IN, moveGroups([move('a.jpg')])), null);
});

test('each detail in its own words', () => {
  assert.deepEqual(texts({ leaves_sync: 'OneDrive' }), ['Leaves OneDrive']);
  assert.deepEqual(texts({ cross_drive: 'D:' }), ['Copied to drive D:, checked, then removed here']);
  assert.deepEqual(texts({ cross_drive: '\\\\nas\\media' }), ['Copied to \\\\nas\\media, checked, then removed here']);
  assert.deepEqual(texts({ cross_drive: '/Volumes/Backup' }), ['Copied to /Volumes/Backup, checked, then removed here']);
  assert.deepEqual(texts({ compound: '.tar.gz' }), ['Recognised as one archive (.tar.gz)']);
  // A rule can list any two-part type, and most are no archive
  assert.deepEqual(texts({ compound: '.user.js' }), ['Recognised as one file type (.user.js)']);
  assert.deepEqual(texts({}, 'example.com'), ['from example.com']);
  assert.deepEqual(texts({}, null), []);
});

test('what a file holds: "No file type in its name" only when its name has none', () => {
  const pdf = { detected_type: '.pdf', detected_kind: 'a PDF' };
  assert.deepEqual(texts({ ...pdf, name_type: '' }), ['No file type in its name. Its content is a PDF.']);
  assert.deepEqual(texts({ ...pdf, name_type: '.php' }), ['Its name says .php. Its content is a PDF.']);
  assert.deepEqual(texts(pdf), ['Its content is a PDF.']);
});

test('at most two details, first what changes for the person', () => {
  const all = {
    leaves_sync: 'OneDrive', cross_drive: 'D:', renamed: true, target: 'D:\\x\\a_1.jpg', compound: '.tar.gz',
    unit: { family: 'x', role: 'leader', kind: 'live_photo' }, detected_kind: 'a PDF', name_type: '',
  };
  const kinds = ['sync', 'drive', 'renamed', 'together', 'content', 'compound', 'site'];
  const fields = [['leaves_sync'], ['cross_drive'], ['renamed'], ['unit'], ['detected_kind'], ['compound']];
  // Leaving out the first ones brings the next ones up, so this checks the whole order
  for (let from = 0; from < kinds.length; from++) {
    const item = { ...all };
    for (const [field] of fields.slice(0, from)) item[field] = null;
    assert.deepEqual(rowDetails(move('a.jpg', item), 'example.com').map(d => d.kind), kinds.slice(from, from + 2));
  }
});

test('every set of files kept together has its words, on its row and in the line of them all', () => {
  const sets = {
    live_photo: ['Live Photo, kept together', '1 Live Photo', '2 Live Photos'],
    film_with_subtitles: ['Film with its subtitles, kept together', '1 film with its subtitles', '2 films with their subtitles'],
    photo_with_raw: ['Photo with its RAW copy, kept together', '1 photo with its RAW copy', '2 photos with their RAW copies'],
    photo_in_two_formats: ['Photo saved in two formats, kept together', '1 photo saved in two formats', '2 photos saved in two formats'],
    disc_with_cue_sheet: ['Disc with its cue sheet, kept together', '1 disc with its cue sheet', '2 discs with their cue sheets'],
    subtitle_pair: ['Pair of subtitle files, kept together', '1 pair of subtitle files', '2 pairs of subtitle files'],
    photo_with_edits: ['Photo with its edits, kept together', '1 photo with its edits', '2 photos with their edits'],
    video_with_edits: ['Video with its edits, kept together', '1 video with its edits', '2 videos with their edits'],
    a_set_from_later: ['Set of files, kept together', '1 set of files', '2 sets of files'],
  };
  for (const [kind, [row, one, two]] of Object.entries(sets)) {
    assert.deepEqual(rowDetails(lead('a', kind)).map(d => d.text), [row]);
    assert.equal(togetherLine([lead('a', kind), follow('b', 'a', kind)]), `Kept together: ${one}.`);
    assert.equal(togetherLine([lead('a', kind), follow('b', 'a', kind), lead('c', kind)]), `Kept together: ${two}.`);
  }
  // Each set counts once, however many files it has, and the most common comes first
  assert.equal(togetherLine([
    lead('m.mkv', 'film_with_subtitles'), follow('m.srt', 'm.mkv'), follow('m.en.srt', 'm.mkv'), move('x.jpg'),
    lead('1.heic'), follow('1.mov', '1.heic'), lead('2.heic'), follow('2.mov', '2.heic'),
  ]), 'Kept together: 2 Live Photos and 1 film with its subtitles.');
});

test('a file kept together shows under the file it follows, and on its own when that one is not listed', () => {
  const rows = [move('x.jpg'), lead('1.heic'), follow('1.mov', '1.heic'), follow('1.aae', '1.heic'), lead('2.heic'), move('y.jpg')];
  assert.deepEqual(childRows(rows), [false, false, true, true, false, false]);
  // Find can match only the file that follows, or it and another set
  assert.deepEqual(childRows([follow('1.mov', '1.heic')]), [false]);
  assert.deepEqual(childRows([lead('2.heic'), follow('1.mov', '1.heic')]), [false, false]);
  assert.deepEqual(childRows([lead('1.heic'), move('x.jpg'), follow('1.mov', '1.heic')]), [false, false, false]);
});

const leaving = (name, folder = PICTURES, category = 'images', service = 'OneDrive') =>
  move(name, { leaves_sync: service }, folder, category);
const synced = { service: 'OneDrive', folder: 'C:\\Users\\me\\OneDrive' };
const words = n => [n.title, n.text, n.change?.label ?? null];

test('files that would leave a synced folder: what, why, and the rule to change', () => {
  const nine = Array.from({ length: 9 }, (_, i) => leaving(`${i}.jpg`));
  const plan = { folder: IN, items: [...nine, move('b.pdf', {}, `${IN}\\Documents`, 'documents')], synced };
  const [inPlan, ...more] = syncNotices(plan, 'plan', 'en-US');
  assert.deepEqual(more, []);
  assert.deepEqual(words(inPlan), [
    '9 files would leave OneDrive.',
    `Images go to ${PICTURES}, which OneDrive does not sync. They will no longer be on your other devices.`,
    'Change where Images go',
  ]);
  assert.equal(inPlan.change.rule, 'images');
  assert.deepEqual(words(syncNotices(plan, 'summary', 'en-US')[0]), [
    'Desktop is synced with OneDrive.',
    `9 files would leave OneDrive, because Images go to ${PICTURES}. They would no longer be on your other devices.`,
    'Change where Images go',
  ]);
  // One file, and a rule whose name is no plural
  const one = { folder: IN, items: [leaving('a.mp3', 'D:\\Music', 'music')], synced };
  assert.deepEqual(words(syncNotices(one, 'plan', 'en-US')[0]), [
    '1 file would leave OneDrive.',
    'Music goes to D:\\Music, which OneDrive does not sync. It will no longer be on your other devices.',
    'Change where Music goes',
  ]);
});

test('several rules, folders and services', () => {
  const two = { folder: IN, synced, items: [leaving('a.jpg'), leaving('b.mp3', 'D:\\Music', 'music')] };
  assert.deepEqual(words(syncNotices(two, 'plan', 'en-US')[0]).slice(1), [
    `Images go to ${PICTURES} and Music goes to D:\\Music, which OneDrive does not sync. They will no longer be on your other devices.`,
    'Edit rules',
  ]);
  const many = { ...two, items: [...two.items, leaving('c.pdf', 'D:\\Docs', 'documents')] };
  assert.equal(syncNotices(many, 'plan', 'en-US')[0].text,
    'They go to 3 folders that OneDrive does not sync. They will no longer be on your other devices.');
  assert.equal(syncNotices(many, 'summary', 'en-US')[0].text,
    '3 files would leave OneDrive, because they go to 3 folders outside it. They would no longer be on your other devices.');
  // The home folder holds synced folders but is not synced, so its notice does not say it is
  const home = {
    folder: 'C:\\Users\\me', synced: null,
    items: [leaving('a.jpg', PICTURES, 'images', 'Dropbox'), leaving('b.jpg'), leaving('c.jpg')],
  };
  assert.deepEqual(syncNotices(home, 'summary', 'en-US').map(n => [n.title, n.text]), [
    ['2 files would leave OneDrive.', 'Images go to me\\Pictures. They would no longer be on your other devices.'],
    ['1 file would leave Dropbox.', 'Images go to me\\Pictures. It would no longer be on your other devices.'],
  ]);
});

test('files that go to another drive', () => {
  const away = (name, category, folder = 'D:\\Videos', over = {}) => move(name, { cross_drive: folder.slice(0, 2), ...over }, folder, category);
  const say = items => { const n = driveNotice(IN, moveGroups(items), 'en-US'); return [n.title, n.text]; };
  assert.deepEqual(say([away('a.mp4', 'video'), away('b.mp4', 'video'), away('c.mp4', 'video'), move('d.jpg')]), [
    '3 videos go to another drive.', 'FrostSweep copies each one to D:\\Videos, checks the copy, then removes the original.',
  ]);
  assert.deepEqual(say([away('a.jpg', 'images', 'D:\\Pictures')]), [
    '1 image goes to another drive.', 'FrostSweep copies it to D:\\Pictures, checks the copy, then removes the original.',
  ]);
  assert.equal(say([away('a.jpg', 'images'), away('b.mp4', 'video')])[0], '2 files go to another drive.');
  // Subtitles go with the video, and are none
  assert.equal(say([away('a.mkv', 'video'), away('a.srt', 'video', 'D:\\Videos', { unit: { family: 'x', role: 'follower', kind: 'film_with_subtitles' } })])[0],
    '2 files go to another drive.');
  assert.deepEqual(say([away('a.pdf', 'documents', 'D:\\Docs'), away('b.mp3', 'music', 'E:\\Music')]), [
    '2 files go to other drives.', 'FrostSweep copies each one to D:\\Docs or E:\\Music, checks the copy, then removes the original.',
  ]);
});
