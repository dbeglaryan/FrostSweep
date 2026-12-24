// Sizes, counts, plurals, dates and durations, in the words of section 7.2 of the design.
// Digit grouping and the 12 or 24-hour clock follow the system's locale. Every function takes a
// locale as its last argument, so tests get the same result on any computer.

const UNITS = ['KB', 'MB', 'GB', 'TB', 'PB'];
// The words around a date are English, so its month is too. A month is never a number alone.
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const numberFormats = new Map<string, Intl.NumberFormat>();

/**
 * n with the locale's grouping and decimal mark, and always the digits 0 to 9 beside English words.
 * It shows at least `fewest` and at most `most` decimals.
 */
function digits(n: number, fewest: number, most: number, locale?: string): string {
  const key = `${locale ?? ''}|${fewest}|${most}`;
  let format = numberFormats.get(key);
  if (!format) {
    format = new Intl.NumberFormat(locale, {
      minimumFractionDigits: fewest, maximumFractionDigits: most, numberingSystem: 'latn',
    });
    numberFormats.set(key, format);
  }
  return format.format(n);
}

/** 1204 -> "1,204" (in en-US). */
export function formatCount(n: number, locale?: string): string {
  return digits(n, 0, 0, locale);
}

/** A number someone typed, such as a size limit: up to two decimals, and none when it is whole. */
export function formatNumber(n: number, locale?: string): string {
  return digits(n, 0, 2, locale);
}

/**
 * Base 1024. One decimal below 10 and none from 10 up: 48 KB, 412 KB, 4.2 MB, 18 MB, 1.2 GB.
 * Never more than three digits, so 1,000 to 1,023 of a unit is shown as 1.0 of the next one.
 */
export function formatSize(bytes: number, locale?: string): string {
  const b = Math.max(0, Math.round(bytes));
  if (b < 1000) return `${formatCount(b, locale)} ${b === 1 ? 'byte' : 'bytes'}`;
  let value = b / 1024;
  let unit = 0;
  for (;;) {
    const tenths = Math.round(value * 10) / 10;
    if (tenths < 10) return `${digits(tenths, 1, 1, locale)} ${UNITS[unit]}`;
    const whole = Math.round(value);
    if (whole < 1000 || unit === UNITS.length - 1) return `${digits(whole, 0, 0, locale)} ${UNITS[unit]}`;
    value /= 1024;
    unit++;
  }
}

/** "1 file", "2 files". The count is grouped for the locale. */
export function plural(n: number, one: string, many: string, locale?: string): string {
  return `${formatCount(n, locale)} ${n === 1 ? one : many}`;
}

export function countFiles(n: number, locale?: string): string {
  return plural(n, 'file', 'files', locale);
}

export function countFolders(n: number, locale?: string): string {
  return plural(n, 'folder', 'folders', locale);
}

/** For rows that can be files or whole folders, such as a project kept whole. */
export function countItems(n: number, locale?: string): string {
  return plural(n, 'item', 'items', locale);
}

export function countRuns(n: number, locale?: string): string {
  return plural(n, 'run', 'runs', locale);
}

export function countFileTypes(n: number, locale?: string): string {
  return plural(n, 'file type', 'file types', locale);
}

/** "1 extra copy uses", "2 extra copies use": the verb follows the count. */
export function extraCopiesUse(n: number, locale?: string): string {
  return n === 1 ? `${formatCount(n, locale)} extra copy uses` : `${formatCount(n, locale)} extra copies use`;
}

/**
 * "a", "a and b", "a, b and c". With serialComma, "a, b, and c": the reasons a file could not move
 * are whole clauses, and the comma keeps the last two apart (section 6.2).
 */
export function joinAnd(parts: string[], serialComma = false): string {
  if (parts.length <= 1) return parts.join('');
  if (parts.length === 2) return `${parts[0]} and ${parts[1]}`;
  return `${parts.slice(0, -1).join(', ')}${serialComma ? ',' : ''} and ${parts.at(-1)}`;
}

/** The first letter in upper case, for a phrase that starts a sentence. */
export function sentence(phrase: string): string {
  return phrase.charAt(0).toUpperCase() + phrase.slice(1);
}

const twoDigits = (n: number) => String(n).padStart(2, '0');

/** Whether the locale's clock has AM and PM. */
export function uses12Hours(locale?: string): boolean {
  const cycle = new Intl.DateTimeFormat(locale, { hour: 'numeric' }).resolvedOptions().hourCycle;
  return cycle === 'h11' || cycle === 'h12';
}

/** "14:02" or "2:02 PM", by the locale's clock. The words stay English either way. */
export function formatTime(date: Date, locale?: string): string {
  const h = date.getHours();
  const m = twoDigits(date.getMinutes());
  return uses12Hours(locale) ? `${(h + 11) % 12 + 1}:${m} ${h < 12 ? 'AM' : 'PM'}` : `${twoDigits(h)}:${m}`;
}

/** "18 Dec 2026". */
export function formatDate(date: Date): string {
  return `${date.getDate()} ${MONTHS[date.getMonth()]} ${date.getFullYear()}`;
}

/** A date field's value, "2026-12-01", as "1 Dec 2026". Read as written, so no time zone moves it. */
export function formatDay(isoDay: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDay);
  return m ? `${Number(m[3])} ${MONTHS[Number(m[2]) - 1] ?? m[2]} ${m[1]}` : isoDay;
}

/**
 * When something happened: "today at 14:02", "yesterday at 09:15", otherwise "18 Dec 2026, 09:15".
 * With start, the first word has a capital: "Today at 14:02". A time the engine wrote without a
 * zone, such as "2026-12-24T14:02:11", is read as this computer's time, which is how it was written.
 */
export function formatWhen(
  when: Date | string, now: Date = new Date(), { start = false, locale }: { start?: boolean; locale?: string } = {},
): string {
  const date = typeof when === 'string' ? new Date(when) : when;
  if (Number.isNaN(date.getTime())) return typeof when === 'string' ? when : '';
  const time = formatTime(date, locale);
  const sameDay = (a: Date, b: Date) =>
    a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
  if (sameDay(date, now)) return `${start ? 'Today' : 'today'} at ${time}`;
  if (sameDay(date, new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1))) {
    return `${start ? 'Yesterday' : 'yesterday'} at ${time}`;
  }
  return `${formatDate(date)}, ${time}`;
}

/**
 * The time left while files move (section 5.9), or null while it is too early to guess or too
 * little is left to matter. Below a minute it is rounded to 10 seconds, below an hour to minutes.
 */
export function formatTimeLeft(secondsLeft: number, secondsElapsed: number): string | null {
  if (secondsElapsed < 5 || !(secondsLeft > 10)) return null;
  if (secondsLeft < 60) {
    const tens = Math.round(secondsLeft / 10) * 10;
    return tens >= 60 ? 'About 1 minute left' : `About ${tens} seconds left`;
  }
  if (secondsLeft < 3600) {
    const minutes = Math.min(59, Math.max(1, Math.round(secondsLeft / 60)));
    return minutes === 1 ? 'About 1 minute left' : `About ${minutes} minutes left`;
  }
  return 'More than an hour left';
}

/** The name "Save receipt…" offers (section 5.10): "FrostSweep receipt 2026-12-24 14-02.csv". */
export function receiptName(date: Date): string {
  const day = `${date.getFullYear()}-${twoDigits(date.getMonth() + 1)}-${twoDigits(date.getDate())}`;
  return `FrostSweep receipt ${day} ${twoDigits(date.getHours())}-${twoDigits(date.getMinutes())}.csv`;
}
