// What the plan says about a file beside its name and size: that it leaves a synced folder or this
// drive, that its name was taken, what it is kept together with, and what its content is. Also the
// same facts for the whole plan: the line of what is kept together, and the notices over the groups.
// All of it comes from the plan. An older file service sends less, and then less is said.
//
// Runtime imports name the .ts file, so the unit tests can load this module in Node.
import type { Plan, PlanItem } from '../types';
import { baseName } from './errors.ts';
import { countFiles, formatCount, joinAnd, plural, sentence, visible } from './format.ts';
import { categoryLabel, folderOf, nameOf, type MoveGroup } from './plan.ts';
import { destinationText } from './summary.ts';

/** What a line in the Details column of a file is about. */
export type DetailKind = 'sync' | 'drive' | 'renamed' | 'together' | 'content' | 'compound' | 'site';

export interface RowDetail {
  kind: DetailKind;
  text: string;
}

/** The most details a row shows. */
export const MOST_DETAILS = 2;

// What each set of files kept together is, for one and for more.
const SETS = new Map<string, [string, string]>([
  ['live_photo', ['Live Photo', 'Live Photos']],
  ['film_with_subtitles', ['film with its subtitles', 'films with their subtitles']],
  ['photo_with_raw', ['photo with its RAW copy', 'photos with their RAW copies']],
  ['photo_in_two_formats', ['photo saved in two formats', 'photos saved in two formats']],
  ['disc_with_cue_sheet', ['disc with its cue sheet', 'discs with their cue sheets']],
  ['subtitle_pair', ['pair of subtitle files', 'pairs of subtitle files']],
  ['photo_with_edits', ['photo with its edits', 'photos with their edits']],
  ['video_with_edits', ['video with its edits', 'videos with their edits']],
]);
// For a set this page does not know yet, from a later file service.
const OTHER_SET: [string, string] = ['set of files', 'sets of files'];

function setWords(kind: string): [string, string] {
  return SETS.get(kind) ?? OTHER_SET;
}

/** "Copied to drive D:, checked, then removed here". A share or a mounted folder has no letter. */
function driveText(drive: string): string {
  return `Copied to ${/^[a-z]:$/i.test(drive) ? `drive ${drive}` : drive}, checked, then removed here`;
}

/** Only what the first bytes showed is said here: the name says the rest itself. */
function contentText(item: PlanItem): string {
  const content = `Its content is ${item.detected_kind}.`;
  if (item.name_type === '') return `No file type in its name. ${content}`;
  return item.name_type ? `Its name says ${item.name_type}. ${content}` : content;
}

// A two-part type is an archive when it is a packed .tar, else only two parts read as one, as in
// a rule of the person's own that lists .user.js.
function compoundText(type: string): string {
  return `Recognised as one ${/^\.(tar|cpio)\./i.test(type) ? 'archive' : 'file type'} (${type})`;
}

/**
 * The Details of a file that moves: at most two, first what changes for the person, such as leaving
 * a synced folder, then what only explains. `site` is where the file was downloaded from, once known.
 */
export function rowDetails(item: PlanItem, site: string | null = null): RowDetail[] {
  const details: RowDetail[] = [];
  if (item.leaves_sync) details.push({ kind: 'sync', text: `Leaves ${item.leaves_sync}` });
  if (item.cross_drive) details.push({ kind: 'drive', text: driveText(item.cross_drive) });
  if (item.renamed) details.push({ kind: 'renamed', text: `Name taken. It will be called ${visible(nameOf(item.target))}` });
  if (item.unit) details.push({ kind: 'together', text: `${sentence(setWords(item.unit.kind)[0])}, kept together` });
  if (item.detected_kind) details.push({ kind: 'content', text: contentText(item) });
  if (item.compound) details.push({ kind: 'compound', text: compoundText(item.compound) });
  if (site) details.push({ kind: 'site', text: `from ${site}` });
  return details.slice(0, MOST_DETAILS);
}

/**
 * Whether each row belongs under the one above it: a file kept together with a file listed over it.
 * The plan puts the files of a set one after the other, the one that leads first. While find shows
 * only a file that follows, it is a row of its own.
 */
export function childRows(items: PlanItem[]): boolean[] {
  let family: string | null = null;
  return items.map(({ source, unit }) => {
    if (unit?.role === 'follower') return unit.family === family;
    family = unit ? source : null;
    return false;
  });
}

/**
 * "Kept together: 12 Live Photos and 1 film with its subtitles.", most sets first, or '' when
 * nothing is kept together.
 */
export function togetherLine(items: PlanItem[], locale?: string): string {
  const counts = new Map<[string, string], number>();
  for (const { unit } of items) {
    if (unit?.role !== 'leader') continue;
    const words = setWords(unit.kind);
    counts.set(words, (counts.get(words) ?? 0) + 1);
  }
  if (counts.size === 0) return '';
  const sets = [...counts].sort((a, b) => b[1] - a[1]).map(([[one, many], n]) => plural(n, one, many, locale));
  return `Kept together: ${joinAnd(sets)}.`;
}

/** A notice over the groups of the plan, or in the summary. */
export interface PlanNotice {
  key: string;
  kind: 'sync' | 'drive';
  title: string;
  text: string;
  /** The rule to change, and what the link to it says. rule is null when there are several. */
  change: { rule: string | null; label: string } | null;
}

// "Images go", "Music goes": the rule's name is the subject.
function goes(label: string): string {
  return `${label} ${/s$/i.test(label) ? 'go' : 'goes'}`;
}

interface Leaving {
  files: number;
  places: Map<string, Set<string>>;  // each rule, and the folders it sends these files to
}

function leavingBy(items: PlanItem[]): Map<string, Leaving> {
  const found = new Map<string, Leaving>();
  for (const item of items) {
    if (!item.leaves_sync) continue;
    let leaving = found.get(item.leaves_sync);
    if (!leaving) found.set(item.leaves_sync, leaving = { files: 0, places: new Map() });
    leaving.files += 1;
    let folders = leaving.places.get(item.category);
    if (!folders) leaving.places.set(item.category, folders = new Set());
    folders.add(folderOf(item.target));
  }
  return new Map([...found].sort((a, b) => b[1].files - a[1].files));
}

/**
 * The files that leave a synced folder: one notice for each service, most files first. In the plan
 * it says what will happen; the summary says it before the plan opens, as what would happen.
 */
export function syncNotices(plan: Pick<Plan, 'folder' | 'items' | 'synced'>, where: 'plan' | 'summary', locale?: string): PlanNotice[] {
  return [...leavingBy(plan.items)].map(([service, { files, places }]) => {
    const pairs = [...places].flatMap(([rule, folders]) => [...folders].map(folder => ({ rule, folder })));
    const them = files === 1 ? 'It' : 'They';
    // A sentence with more folders than two would be a list, and the groups below are that list.
    const why = pairs.length <= 2
      ? joinAnd([...places].map(([rule, folders]) =>
        `${goes(categoryLabel(rule))} to ${joinAnd([...folders].map(f => destinationText(plan.folder, f)))}`))
      : null;
    const count = formatCount(pairs.length, locale);
    const title = `${countFiles(files, locale)} would leave ${service}.`;
    const rules = [...places.keys()];
    const change = rules.length === 1
      ? { rule: rules[0], label: `Change where ${goes(categoryLabel(rules[0]))}` } : { rule: null, label: 'Edit rules' };
    if (where === 'plan') {
      const go = why ? `${why}, which ${service} does not sync` : `They go to ${count} folders that ${service} does not sync`;
      return { key: service, kind: 'sync', title, text: `${go}. ${them} will no longer be on your other devices.`, change };
    }
    const lost = `${them} would no longer be on your other devices.`;
    const because = why ? `because ${why}` : `because they go to ${count} folders outside it`;
    // A folder that only holds a synced one, such as the home folder, is not synced itself.
    return plan.synced?.service === service
      ? {
        key: service, kind: 'sync', change, title: `${baseName(plan.folder)} is synced with ${service}.`,
        text: `${title.slice(0, -1)}, ${because}. ${lost}`,
      }
      : { key: service, kind: 'sync', change, title, text: `${sentence(because.slice('because '.length))}. ${lost}` };
  });
}

// What the files of a rule are called, for the rules whose name says it. Any other rule moves files.
const NOUNS = new Map<string, [string, string]>([
  ['image', ['image', 'images']], ['images', ['image', 'images']], ['video', ['video', 'videos']], ['videos', ['video', 'videos']],
]);

/**
 * "3 videos go to another drive.": they are copied, which takes longer, so the plan says how. null
 * when every file stays on its drive.
 */
export function driveNotice(folder: string, groups: MoveGroup[], locale?: string): PlanNotice | null {
  let files = 0;
  const drives = new Set<string>();
  const folders = new Set<string>();
  const nouns = new Set<[string, string] | undefined>();
  for (const group of groups) {
    for (const item of group.items) {
      if (!item.cross_drive) continue;
      files += 1;
      drives.add(item.cross_drive);
      folders.add(group.folder);
      // The video of a Live Photo goes with the images but is none.
      nouns.add(item.unit?.role === 'follower' ? undefined : NOUNS.get(item.category));
    }
  }
  if (files === 0) return null;
  const [noun] = nouns;
  const [one, many] = nouns.size === 1 && noun ? noun : ['file', 'files'];
  const drive = drives.size === 1 ? 'another drive' : 'other drives';
  const to = folders.size <= 2 ? [...folders].map(f => destinationText(folder, f)).join(' or ') : 'its new folder';
  return {
    key: 'drive', kind: 'drive', change: null,
    title: `${plural(files, one, many, locale)} ${files === 1 ? 'goes' : 'go'} to ${drive}.`,
    text: `FrostSweep copies ${files === 1 ? 'it' : 'each one'} to ${to}, checks the copy, then removes the original.`,
  };
}
