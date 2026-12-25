export interface FilterParams {
  min_size_mb?: number | null;
  max_size_mb?: number | null;
  after_date?: string | null;
  before_date?: string | null;
  ext_whitelist?: string[] | null;
  ext_blacklist?: string[] | null;
}

export interface LeftAlone {
  counts: Record<string, number>;
  // code: why, as a word that never changes. An older file service sends none.
  items: { path: string; reason: string; kind: 'file' | 'folder'; detail: string; code?: string }[];
  total: number;
}

export interface PlanItem {
  source: string;
  target: string;
  category: string;
  size: number;
  renamed: boolean;
  // The rest say how the file was sorted, for the Details of its row. An older file service sends
  // none of them, and a newer one null for what does not apply.
  how?: string;                   // how its rule was found: 'extension', 'content', 'family' and so on
  suffix?: string;                // the type that decided, or '' for none
  subfolder?: string;             // for Other Files, the folder for its type
  folder_renamed?: boolean;       // that folder has a safer name than the type
  compound?: string | null;       // a two-part type read as one: '.tar.gz'
  detected_type?: string | null;  // the type its first bytes show, when they decided
  detected_kind?: string | null;  // that type in words, with an article: 'a PDF'
  name_type?: string | null;      // the type its own name gives then: '.php', or '' for none
  cross_drive?: string | null;    // the drive it goes to, when that is another one: 'D:'
  leaves_sync?: string | null;    // the service whose synced folder it leaves: 'OneDrive'
  unit?: PlanUnit | null;         // the files it is kept together with
}

/** Files kept together: they move together or not at all. The one that leads comes first in the plan. */
export interface PlanUnit {
  family: string;  // the source of the file that leads, the same on every file of the set
  role: 'leader' | 'follower';
  kind: string;    // what the set is: 'live_photo' and so on. A later service may send a new one.
}

/** A file, or a folder kept whole, that stays where it is. */
export interface PlanSkip {
  source: string;
  reason: string;
  match: string | null;  // the identical copy, or the name that was taken
  code?: string;         // why, as a word that never changes. An older file service sends none.
}

export interface Plan {
  plan_id: string;
  folder: string;
  total: number;
  total_size_bytes: number;
  filtered_out: number;
  // How big the files are that the plan leaves, without the folders kept whole and files with no size.
  staying_size?: { bytes: number; files: number; folders_not_measured: number; files_not_measured: number };
  items: PlanItem[];
  skipped: PlanSkip[];
  left_alone: LeftAlone;
  // About synced folders. An older file service sends none of these.
  leaving_sync?: Record<string, number>;  // how many files leave each service, most first
  sync_warning?: string | null;           // the same as a sentence. The page has words of its own.
  synced?: { service: string; folder: string } | null;  // what syncs the folder being tidied
}

/** The site each file asked about was downloaded from: a name such as 'example.com', or null. */
export interface OriginsReply {
  plan_id: string;
  items: { source: string; origin_domain: string | null }[];
  not_in_plan: string[];
}

export interface OrganizeResult {
  left_alone: LeftAlone;
  dry_run: boolean;
  total_processed: number;
  total_moved: number;
  total_size_bytes: number;
  log_data: LogEntry[];
  moves: [string, string][];
  created_dirs: string[];
  skipped: PlanSkip[];  // the plan's own rows first, then those found during the run
  errors: { file: string; error: string }[];
  stopped?: boolean;    // Stop left files behind: they are rows of skipped with the code 'stopped'
}

export interface LogEntry {
  time: string;
  original_path: string;
  new_path: string;
  category: string;
  dry_run: boolean;
}

export interface UndoResult {
  success: number;
  failed: number;
  errors: string[];
  conflicts: { original_path: string; restored_as: string }[];
  remaining: number;
  stopped?: boolean;  // it was stopped, and remaining files are still to go back
  // Each file of errors once more, with why as a word that never changes: 'gone', 'moved_again',
  // 'link_on_the_way', 'family', 'other_drive' or 'failed'.
  not_put_back?: { path: string; code: string; error: string; later_run: LaterRun | null }[];
}

export interface UndoRun {
  id: string;
  started: string;
  folder: string;
  count: number;          // the files that can go back now
  moved?: number;         // how many the run moved in all
  back?: number;          // how many of them are back already
  stayed?: number | null; // how many it was to move and left, or null when its record does not say
  not_reached?: number;   // how many of those a Stop kept it from
}

/** A run of the history, with its counts as its record knows them. */
export interface HistoryRun {
  id: string;
  started: string;
  folder: string;
  moved: number;
  can_go_back: number;
  back: number;
  gone: number;             // Undo did not find them any more
  stayed: number | null;    // what it was to move and left, or null when its record does not say
  put_back: string | null;  // when Undo last put a file back
  not_reached?: number;     // how many files a Stop kept it from. Only in the reply for one run
}

export interface LaterRun {
  run_id: string;
  started: string;
}

/** A file that a run moved, and where it is now. */
export interface HistoryFile {
  run_id: string;
  item: number;         // its number in the run, which Undo takes
  started: string;      // when the run started
  name: string;         // its old name
  was: string;
  now: string | null;   // null when a later run moved it on and nothing proves where to
  category: string;
  // 'moved': it can go back. 'back': it is back. 'moved_again': a later run moved it on.
  state: 'moved' | 'back' | 'moved_again' | 'missing';
  put_back: string | null;
  later_run: LaterRun | null;
}

/** The files that went to one folder, as a receipt counts them. */
export interface FolderCount {
  folder: string;
  categories: string[];
  files: number;
}

/** A run with the folders its files went to. */
export interface RunRecord {
  run: HistoryRun;
  folders: FolderCount[];
}

/** The report of exact copies. Its lists of files that only share a name are not on the page. */
export interface DuplicateReport {
  left_alone: LeftAlone;
  content_duplicates: Record<string, string[]>;           // the paths of each set of copies
  // An older file service sends none of the optional fields.
  files?: Record<string, { size: number; modified: number }>;  // of every path in a set
  unreadable?: string[];                                  // the paths that could not be compared
  summary: {
    content_dupe_files: number;
    content_dupe_groups: number;
    files_checked?: number;
    wasted_bytes?: number;  // the size of the copies after the first: the most that removing them frees
    empty_files?: number;   // all alike, so in no set
    linked_files?: number;  // other names of a file already counted, which use no space
  };
}

export interface ConfigResponse {
  config: Record<string, unknown>;
  categories: string[];
  // What to point out about the saved rules. An older file service sends none.
  warnings?: RuleWarning[];
}

/**
 * What was wrong with the settings file: it was damaged, it cannot be read now, or a copy of it was
 * kept because a save took the place of rules that nobody had seen.
 */
export type SettingsFileCode = 'settings_damaged' | 'settings_unreadable' | 'settings_kept';

/**
 * A file type that more than one rule lists ('overlap'), or that no file can match ('never_matches').
 * Or a SettingsFileCode, which is about no type and no rule, so those two are empty.
 */
export interface RuleWarning {
  code: string;
  extension: string;
  categories: string[];  // the rules that list it, the one that gets its files first
  detail: string;        // the same as a sentence. The page has words of its own for a file type.
}

export interface CategoryData {
  name: string;
  extensions: string[];
  destination: string;
}
