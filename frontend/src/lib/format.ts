// Sizes, counts, plurals, dates and durations, in one place so that every view writes them the same way.
// Digit grouping, dates and the 12 or 24-hour clock follow the system's locale. Every function that
// needs it takes a locale as its last argument, so tests get the same result on any computer.

const UNITS = ['KB', 'MB', 'GB', 'TB', 'PB'];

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

/** "1 extra copy uses", "2 extra copies use": the verb follows the count. */
export function extraCopiesUse(n: number, locale?: string): string {
  return n === 1 ? `${formatCount(n, locale)} extra copy uses` : `${formatCount(n, locale)} extra copies use`;
}

/**
 * "a", "a and b", "a, b and c". With serialComma, "a, b, and c": the reasons a file could not move
 * are whole clauses, and the comma keeps the last two apart.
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

/** The text with a full stop, unless it ends with one: "5:28 p.m." is how Canada writes a time. */
export function fullStop(text: string): string {
  return text.endsWith('.') ? text : `${text}.`;
}

const twoDigits = (n: number) => String(n).padStart(2, '0');

// A long date has its month as a word: 10/14/26 is another day in another country. The digits are 0 to 9
// as in every other number here, and the year is the one the date fields show.
const STYLES = {
  time: { timeStyle: 'short' }, date: { dateStyle: 'long', calendar: 'gregory' },
} satisfies Record<string, Intl.DateTimeFormatOptions>;
const dateFormats = new Map<string, Intl.DateTimeFormat>();

// A format keeps the time zone it was made in, and the computer's can change while the window is open.
// So it writes UTC, of a date that has in UTC what the clock on the wall says now.
function dated(date: Date, style: keyof typeof STYLES, locale?: string): string {
  const key = `${locale ?? ''}|${style}`;
  let format = dateFormats.get(key);
  if (!format) {
    format = new Intl.DateTimeFormat(locale, { ...STYLES[style], numberingSystem: 'latn', timeZone: 'UTC' });
    dateFormats.set(key, format);
  }
  const wall = new Date(Date.UTC(2000, 0, 1, date.getHours(), date.getMinutes()));
  wall.setUTCFullYear(date.getFullYear(), date.getMonth(), date.getDate());  // Date.UTC(24, …) would be 1924
  // Some locales put a narrow space before PM, which the app's font does not have
  return format.format(wall).replace(/[\u00a0\u202f]/g, ' ');
}

/** "2:02 PM" or "14:02", by the locale's clock. */
export function formatTime(date: Date, locale?: string): string {
  return dated(date, 'time', locale);
}

/** "December 18, 2026" or "18 December 2026", in the locale's order. */
export function formatDate(date: Date, locale?: string): string {
  return dated(date, 'date', locale);
}

/** A date field's value, "2026-12-01", as formatDate writes it. Read as written, so no time zone moves it. */
export function formatDay(isoDay: string, locale?: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDay);
  if (!m) return isoDay;
  const day = new Date(2000, 0, 1);
  day.setFullYear(Number(m[1]), Number(m[2]) - 1, Number(m[3]));  // new Date(24, …) would be 1924
  return formatDate(day, locale);
}

/**
 * When something happened: "today at 2:02 PM", "yesterday at 9:15 AM", otherwise "December 18, 2026, 9:15 AM",
 * or as the locale writes them. With start, the first word has a capital: "Today at 2:02 PM". A time the engine wrote without a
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
  return `${formatDate(date, locale)}, ${time}`;
}

/**
 * A name or a path as the page shows it. The marks that turn the direction of text around can show
 * "holidaygpj.exe" as "holidayexe.jpg", so each is a visible sign here, as is any other character that
 * draws nothing. Only for the screen: a file is copied, found and shown in its folder by its own name.
 */
export function visible(name: string): string {
  // The marks that Arabic, Hebrew and Persian names really hold only place what stands next to them
  return name.replace(/[\p{Cc}\u202A-\u202E\u2066-\u2069]/gu, '\uFFFD');
}

const byName = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

/** The order of names in a list: "photo 2" before "photo 10", as a file manager has it. */
export const compareNames = (a: string, b: string): number => byName.compare(a, b);

/** The name "Save receipt…" offers: "FrostSweep receipt 2026-12-24 14-02.csv". */
export function receiptName(date: Date): string {
  const day = `${date.getFullYear()}-${twoDigits(date.getMonth() + 1)}-${twoDigits(date.getDate())}`;
  return `FrostSweep receipt ${day} ${twoDigits(date.getHours())}-${twoDigits(date.getMinutes())}.csv`;
}
