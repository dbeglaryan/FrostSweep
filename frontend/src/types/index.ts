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
  items: { path: string; reason: string; kind: 'file' | 'folder'; detail: string }[];
  total: number;
}

export interface ScanResult {
  left_alone: LeftAlone;
  extensions: string[];
  stats: ScanStats;
}

export interface ScanStats {
  total_files: number;
  total_size_bytes: number;
  total_size_mb: number;
  breakdown: Record<string, { count: number; size: number; size_mb: number }>;
  top_5_largest: { name: string; size_mb: number }[];
}

export interface PlanItem {
  source: string;
  target: string;
  category: string;
  size: number;
  renamed: boolean;
}

/** A file, or a folder kept whole, that stays where it is. */
export interface PlanSkip {
  source: string;
  reason: string;
  match: string | null;  // the identical copy, or the name that was taken
}

export interface Plan {
  plan_id: string;
  folder: string;
  total: number;
  total_size_bytes: number;
  filtered_out: number;
  items: PlanItem[];
  skipped: PlanSkip[];
  left_alone: LeftAlone;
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
}

export interface UndoRun {
  id: string;
  started: string;
  folder: string;
  count: number;
}

export interface DuplicateReport {
  left_alone: LeftAlone;
  name_duplicates: Record<string, string[]>;
  content_duplicates: Record<string, string[]>;
  summary: {
    name_dupe_files: number;
    name_dupe_groups: number;
    content_dupe_files: number;
    content_dupe_groups: number;
  };
}

export interface ConfigResponse {
  config: Record<string, unknown>;
  categories: string[];
}

export interface CategoryData {
  name: string;
  extensions: string[];
  destination: string;
}

export type LogLevel = 'info' | 'success' | 'warning' | 'danger';

export interface ActivityEntry {
  id: number;
  time: string;
  message: string;
  level: LogLevel;
}
