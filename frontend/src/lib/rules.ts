// The Rules page: the rules as they are being edited, what stops them from being saved, and the
// words beside them. The file service has the last word on every rule; what can be told here is
// told before anything is sent, at the field it is about.
//
// Runtime imports name the .ts file, so the unit tests can load this module in Node.
import { ApiError } from '../api/client.ts';
import type { CategoryData, ConfigResponse, RuleWarning, SettingsFileCode } from '../types';
import { baseName } from './errors.ts';
import { OTHER_RULE } from './filters.ts';
import { formatCount, joinAnd } from './format.ts';
import { categoryKey, categoryLabel, categoryNameProblem } from './plan.ts';
import { destinationText, type PathWords } from './summary.ts';

/** A rule on the page, with the changes that are not saved yet. */
export interface RuleDraft {
  id: string;            // stays the same while the rule is edited, also when it gets a new name
  saved: string | null;  // the name it is saved under, or null for a new rule
  name: string;          // as typed
  extensions: string[];
  destination: string;
  typed: string;         // what is in "Add a file type" and is not added yet
}

export type RuleField = 'name' | 'folder' | 'types';
export type RuleProblems = Partial<Record<RuleField, string>>;
/**
 * The messages under the fields, by the id of the rule. A Map, because a rule can be called
 * Constructor, and a plain object already has something under that name.
 */
export type ProblemMap = ReadonlyMap<string, RuleProblems>;

/** The rules in a reply of the file service. */
export function toCategories(cfg: ConfigResponse): CategoryData[] {
  return cfg.categories.map(name => ({
    name,
    extensions: (cfg.config[name] as string[]) || [],
    destination: (cfg.config[`${name}_location`] as string) || '',
  }));
}

/** The rules as saved, ready to edit. Other Files comes last here, as it does when files are matched. */
export function draftsOf(rules: CategoryData[]): RuleDraft[] {
  const drafts = rules.map((r): RuleDraft => ({
    id: r.name, saved: r.name, name: categoryLabel(r.name), extensions: r.extensions, destination: r.destination, typed: '',
  }));
  return [...drafts.filter(d => d.saved !== OTHER_RULE), ...drafts.filter(d => d.saved === OTHER_RULE)];
}

/** An empty rule, before Other Files. A ':' cannot be in a rule's name, so the id is never another rule's. */
export function addDraft(drafts: RuleDraft[], n: number): { drafts: RuleDraft[]; id: string } {
  const id = `:new-${n}`;
  const at = drafts.findIndex(d => d.saved === OTHER_RULE);
  const next = [...drafts];
  next.splice(at < 0 ? next.length : at, 0, { id, saved: null, name: '', extensions: [], destination: '', typed: '' });
  return { drafts: next, id };
}

/** Whether a new rule has nothing in it yet, so that nothing is lost without it. */
export function isEmptyDraft(d: RuleDraft): boolean {
  return d.saved === null && !d.name.trim() && d.extensions.length === 0 && !d.destination.trim() && !d.typed.trim();
}

// A name that was not touched is sent back as it is saved, whatever its capital letters are.
function keyOf(d: RuleDraft): string {
  return d.saved !== null && d.name === categoryLabel(d.saved) ? d.saved : categoryKey(d.name);
}

/** The name of a rule on the page: as typed, or that it is new. */
export function draftName(d: RuleDraft): string {
  return d.name.trim() || (d.saved !== null ? categoryLabel(d.saved) : 'New rule');
}

/** The name a rule is saved under, for what is said of the saved rule while a new name is typed. */
export function savedName(d: RuleDraft): string {
  return d.saved !== null ? categoryLabel(d.saved) : draftName(d);
}

/** Whether this rule differs from the saved one. A new rule does as soon as something is in it. */
export function isChanged(d: RuleDraft, saved: CategoryData[]): boolean {
  const was = saved.find(r => r.name === d.saved);
  if (!was) return !isEmptyDraft(d);
  return keyOf(d) !== was.name || d.destination !== was.destination || d.typed.trim() !== ''
    || JSON.stringify(d.extensions) !== JSON.stringify(was.extensions);
}

export function changedDrafts(drafts: RuleDraft[], saved: CategoryData[]): RuleDraft[] {
  return drafts.filter(d => isChanged(d, saved));
}

/** "Your changes to the Music rule are not saved yet." */
export function unsavedLine(changed: RuleDraft[], locale?: string): string {
  if (changed.length !== 1) return `Your changes to ${formatCount(changed.length, locale)} rules are not saved yet.`;
  if (changed[0].saved === null && !changed[0].name.trim()) return 'Your new rule is not saved yet.';
  // The name it is saved under: a new name is one of the changes.
  return `Your changes to the ${savedName(changed[0])} rule are not saved yet.`;
}

const TYPE_HELP = 'Type a file type, such as .opus.';

/** One file type as it is matched: ".opus" for ".OPUS" and "*.opus", or null for what is none. */
export function cleanType(text: string): string | null {
  // Pasted text can hold marks nobody sees, and a type with one would match no file.
  const type = text.replace(/\p{Cf}/gu, '').trim().toLowerCase().normalize('NFC').replace(/^\*(?=\.)/, '');
  return /^\.(?!\.)[^\s\\/:*?"<>|,;]*[^\s\\/:*?"<>|,;.]$/.test(type) ? type : null;
}

/**
 * Adds what is typed in "Add a file type" to the rule. Several types can be pasted at once. What
 * cannot be added stays in the field, with the reason.
 */
export function commitTyped(d: RuleDraft, all: RuleDraft[]): { draft: RuleDraft; problem: string | null } {
  const extensions = [...d.extensions];
  const own = new Set(extensions.map(e => cleanType(e) ?? e));
  const left: string[] = [];
  let problem: string | null = null;
  for (const part of d.typed.split(/[\s,;]+/).filter(Boolean)) {
    // "pdf" can only mean .pdf. The field then shows it with its dot
    const type = cleanType(/^[\p{L}\p{N}]+$/u.test(part) ? `.${part}` : part);
    const owner = type && all.find(o => o.id !== d.id && o.extensions.some(e => (cleanType(e) ?? e) === type));
    if (!type || owner) {
      left.push(part);
      problem ??= owner ? `${type} is already in the ${draftName(owner)} rule.` : TYPE_HELP;
    } else if (!own.has(type)) {
      own.add(type);
      extensions.push(type);
    }
  }
  return { draft: { ...d, extensions, typed: left.join(' ') }, problem };
}

/**
 * The rules as they would be saved, and what must be fixed first. Every rule goes, Other Files too:
 * the file service takes the list as the whole of the rules, and one left out is gone.
 */
export function prepareSave(drafts: RuleDraft[]): { drafts: RuleDraft[]; rules: CategoryData[]; problems: ProblemMap } {
  const problems = new Map<string, RuleProblems>();
  let next = drafts.filter(d => !isEmptyDraft(d));
  for (const { id } of next) {
    const d = next.find(x => x.id === id)!;
    const { draft, problem } = commitTyped(d, next);
    next = next.map(x => (x.id === id ? draft : x));
    // Two rules with one name: the message goes to the one that was given the name.
    const renamed = d.saved === null || keyOf(d) !== d.saved;
    const taken = renamed ? next.filter(x => x.id !== id).map(keyOf) : [];
    const name = categoryNameProblem(keyOf(d), taken);
    if (name || problem) problems.set(id, { ...(name ? { name } : {}), ...(problem ? { types: problem } : {}) });
  }
  return {
    drafts: next, problems,
    rules: next.map(d => ({ name: keyOf(d), extensions: d.extensions, destination: d.destination.trim() })),
  };
}

/** The first field with a message, in the order of the page. */
export function firstProblem(drafts: RuleDraft[], problems: ProblemMap): { id: string; field: RuleField } | null {
  for (const d of drafts) {
    const field = (['name', 'folder', 'types'] as const).find(f => problems.get(d.id)?.[f]);
    if (field) return { id: d.id, field };
  }
  return null;
}

/**
 * The rules that are not ticked under "File types to sort", after a save: a rule with a new name
 * stays unticked, or its files would start to move because of its name.
 */
export function renamedLeftOut(leftOut: string[], drafts: RuleDraft[]): string[] {
  const names = new Map(drafts.filter(d => d.saved !== null).map(d => [d.saved, keyOf(d)]));
  return leftOut.map(name => names.get(name) ?? name);
}

const SHOWN_TYPES = 7;

/** ".jpg, .jpeg, .png, .gif, .webp, .heic, .svg and 6 more". */
export function typesLine(types: string[], locale?: string): string {
  if (types.length <= SHOWN_TYPES) return joinAnd(types);
  return `${types.slice(0, SHOWN_TYPES).join(', ')} and ${formatCount(types.length - SHOWN_TYPES, locale)} more`;
}

/** What Enter, Backspace or a Remove button did to the types of a rule, or '' for nothing. */
export function typesChange(before: string[], after: string[], locale?: string): string {
  const added = after.filter(t => !before.includes(t));
  const removed = before.filter(t => !after.includes(t));
  return [
    added.length > 0 ? `Added ${typesLine(added, locale)}.` : '',
    removed.length > 0 ? `Removed ${typesLine(removed, locale)}.` : '',
  ].filter(Boolean).join(' ');
}

/** Where a rule's files go: from the folder on Tidy when it is inside it, else in full. */
export function goesTo(d: RuleDraft, folder: string): PathWords {
  const path = d.destination.trim();
  if (!path) return { before: 'Goes to a folder in Downloads' };
  return {
    before: 'Goes to ', path: folder ? destinationText(folder, path) : path,
    after: d.saved === OTHER_RULE ? ', in a folder for each file type' : '',
  };
}

/**
 * What the file service points out about the saved rules, beside this rule: a file type that more
 * than one rule lists, and which of them gets its files, and one that no file can match. What the
 * changes on the page have already put right is left out.
 */
export function warningLines(d: RuleDraft, warnings: RuleWarning[], drafts: RuleDraft[], locale?: string): string[] {
  if (d.saved === null) return [];
  const lists = (rule: string, type: string) =>
    drafts.find(x => x.saved === rule)?.extensions.some(e => (cleanType(e) ?? e) === type) ?? false;
  const shared = new Map<string, { owners: string[]; types: string[] }>();
  const never: string[] = [];
  for (const w of warnings) {
    if (!w.categories.includes(d.saved) || !lists(d.saved, w.extension)) continue;
    if (w.code === 'never_matches') never.push(w.extension);
    if (w.code !== 'overlap') continue;
    const owners = w.categories.filter(rule => lists(rule, w.extension));  // the one that gets the files first
    if (owners.length < 2) continue;
    const key = owners.join(':');
    if (!shared.has(key)) shared.set(key, { owners, types: [] });
    shared.get(key)!.types.push(w.extension);
  }
  const lines = [...shared.values()].map(({ owners, types }) => {
    const one = types.length === 1;
    const names = owners.map(categoryLabel);
    return `${typesLine(types, locale)} ${one ? 'is' : 'are'} in the ${joinAnd(names)} rules. `
      + `These files go to ${names[0]}, because it comes first. Keep ${one ? 'it' : 'each'} in one rule.`;
  });
  if (never.length > 0) {
    lines.push(`${typesLine(never, locale)} can never match a file. FrostSweep reads only the last two parts of a name, as in .tar.gz.`);
  }
  return lines;
}

// The bold sentence of each thing that can be wrong with the settings file. The file service says the
// rest, as only it knows the name of the file it kept.
const FILE_TITLES: Record<SettingsFileCode, string> = {
  settings_damaged: 'Your saved rules were damaged.',
  settings_unreadable: 'Your own rules are not in use.',
  settings_kept: 'A copy of your earlier rules is kept.',
};

export interface FileNotice {
  code: SettingsFileCode | 'other_rules';
  title: string;
  text: string;
}

/**
 * What the page did about the settings file. 'tried': Try again was pressed, and it did not help.
 * 'apart': the saved rules could be read and are others than those on the page, and the person chose to
 * keep their changes, or has not said yet.
 */
export type FileState = '' | 'tried' | 'apart';

/** What to say about the settings file itself. */
export function fileNotices(warnings: RuleWarning[], state: FileState = ''): FileNotice[] {
  const apart: FileNotice[] = state !== 'apart' ? [] : [{
    code: 'other_rules', title: 'This page does not show your saved rules.',
    text: 'FrostSweep sorts by the rules in its settings file. The ones on this page are based on other rules, and are not saved.',
  }];
  return apart.concat(warnings.flatMap(({ code, detail }) => {
    if (!Object.hasOwn(FILE_TITLES, code)) return [];
    if (state === 'apart' && code === 'settings_unreadable') return [];  // it could be read since
    const title = state === 'tried' && code === 'settings_unreadable' ? 'The settings file still cannot be read.' : FILE_TITLES[code as SettingsFileCode];
    return [{ code: code as SettingsFileCode, title, text: detail }];
  }));
}

/** Whether the default rules are in use because the settings file cannot be read, so nothing can be saved. */
export function isUnreadable(warnings: RuleWarning[]): boolean {
  return warnings.some(w => w.code === 'settings_unreadable');
}

/**
 * What to do with the rules on the page once the file service has sent its rules again. 'same': they
 * are those the page has, so changes that are not saved still fit them. 'replace': they are others,
 * and nothing is lost by showing them. 'ask': showing them would drop changes that are not saved.
 * 'keep': the same, but the file cannot be read or was damaged, so what came is no more than the
 * default rules, and there is nothing to give the changes up for.
 */
export function afterReading(cfg: ConfigResponse, saved: CategoryData[], dirty: boolean): 'same' | 'replace' | 'ask' | 'keep' {
  if (JSON.stringify(toCategories(cfg)) === JSON.stringify(saved)) return 'same';
  if (!dirty) return 'replace';
  return (cfg.warnings ?? []).some(w => w.code === 'settings_unreadable' || w.code === 'settings_damaged') ? 'keep' : 'ask';
}

/**
 * What to say once the rules were read again. `before`: the warnings the page had. `replaced`: the page
 * shows other rules now. What is new about the settings file comes first: rules that turn out to be
 * damaged are not in use again. `noticed`: a notice on the page has the same words.
 */
export function readWords(before: RuleWarning[], cfg: ConfigResponse, replaced: boolean): { text: string; noticed: boolean } {
  const now = cfg.warnings ?? [];
  const fresh = newNotices(before, now);
  if (fresh.length > 0) return { text: fresh.map(n => `${n.title} ${n.text}`).join(' '), noticed: true };
  const text = isUnreadable(now) ? ''
    : isUnreadable(before) ? (replaced ? 'Your saved rules are in use again.' : 'The settings file can be read again.')
      : replaced ? 'Your saved rules changed. The page shows them now.' : '';
  return { text, noticed: false };
}

/** What is wrong with the settings file now and was not in the reply before. */
export function newNotices(before: RuleWarning[], now: RuleWarning[]): FileNotice[] {
  return fileNotices(now.filter(w => !before.some(was => was.code === w.code && was.detail === w.detail)));
}

/** The question when the saved rules are others than those with the changes. `saving`: a save asked it. */
export function savedRulesText(unreadable: boolean, changed: RuleDraft[], saving: boolean): string {
  return [
    unreadable ? 'The settings file can be read again.' : 'Your saved rules are not the ones on this page.',
    unsavedLine(changed),
    'What you changed was based on other rules, so it goes when your saved rules are shown.',
    ...(saving ? ['If you save these rules instead, they take the place of all your saved rules.'] : []),
  ].join(' ');
}

interface Sending {
  first: boolean;         // ask for the saved rules before anything is written
  saved: CategoryData[];  // the rules the page knows as saved
  dirty: boolean;         // the page has changes, and they are not given up for the default rules
  read: () => Promise<ConfigResponse>;
  write: () => Promise<ConfigResponse>;
  onRead: (cfg: ConfigResponse) => void;  // what was read does not stop the write, or still cannot be read
}

/**
 * Sends a change to the rules. While the page can show the default rules in place of the person's own,
 * it asks for the saved ones first: a file service that started again since does not know what the page
 * shows, and would save the list over the person's rules. Then nothing is written, and `sent` is false.
 */
export async function sendRules({ first, saved, dirty, read, write, onRead }: Sending): Promise<{ sent: boolean; cfg: ConfigResponse }> {
  if (first) {
    const cfg = await read();
    const unread = cfg.warnings?.find(w => w.code === 'settings_unreadable');
    const found = afterReading(cfg, saved, dirty);
    if (!unread && (found === 'ask' || found === 'replace')) return { sent: false, cfg };
    onRead(cfg);
    if (unread) throw new ApiError(500, unread.detail, 'settings_not_saved', 'other');
  }
  return { sent: true, cfg: await write() };
}

/**
 * Where files that fit no rule go if they are to move: the folder of Other Files as it is saved,
 * which can be any folder. Under its usual name it is "a folder called Other".
 */
export function unmatchedFolder(saved: CategoryData[], folder: string): string {
  const path = saved.find(r => r.name === OTHER_RULE)?.destination.trim() ?? '';
  if (!path || baseName(path) === 'Other') return 'a folder called Other';
  return folder ? destinationText(folder, path) : path;
}

/**
 * What happens to a rule's files once it is deleted, for the question before it. The folder of
 * Other Files is the saved one: only the delete is saved, not the other changes on the page.
 */
export function deleteText(d: RuleDraft, drafts: RuleDraft[], saved: CategoryData[], moveUnknown: boolean, folder: string): string {
  const name = savedName(d);
  const other = unmatchedFolder(saved, folder);
  const where = other === 'a folder called Other' ? other : `${other}, in a folder for each file type,`;
  const elsewhere = d.extensions.some(e => drafts.some(o => o.id !== d.id && o.saved !== null && o.extensions.includes(e)));
  return [
    moveUnknown ? `${name} files will go to ${where} the next time you tidy, because you chose to move files that fit no rule.`
      : `${name} files will stay where they are the next time you tidy.`,
    ...(elsewhere ? ['Those with a file type that another rule lists go by that rule.'] : []),
    'Files that already moved are not touched.',
  ].join(' ');
}

/** Examples of protected folders on this system. */
export function protectedExamples(platform: string): string {
  if (platform === 'win32') return 'Such as C:\\Windows and C:\\Program Files.';
  if (platform === 'darwin') return 'Such as /System and /Applications.';
  return 'Such as /usr and /etc.';
}

// What to do with files that fit no rule is one choice, on Rules and in the options of Tidy. It is
// kept on this computer. Without one they stay where they are.
const MOVE_UNKNOWN_KEY = 'frostsweep-move-files-without-rule';

export function readMoveUnknown(storage?: Pick<Storage, 'getItem'>): boolean {
  try {
    // Even reading localStorage can throw when storage is blocked, so it happens in here.
    return (storage ?? globalThis.localStorage)?.getItem(MOVE_UNKNOWN_KEY) === 'yes';
  } catch {
    return false;
  }
}

export function saveMoveUnknown(move: boolean, storage?: Pick<Storage, 'setItem'>): void {
  try {
    (storage ?? globalThis.localStorage)?.setItem(MOVE_UNKNOWN_KEY, move ? 'yes' : 'no');
  } catch {
    // Not kept, but it still holds until the window closes.
  }
}
