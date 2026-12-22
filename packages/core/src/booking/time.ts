/**
 * Wall-clock times of a business, in its own IANA time zone. Everything stored is UTC
 * milliseconds; only opening hours and what people read are local. No date library: Intl has
 * the zone rules, including daylight saving.
 */

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatter(timeZone: string): Intl.DateTimeFormat {
  let f = formatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
    formatters.set(timeZone, f);
  }
  return f;
}

export function isTimeZone(value: string): boolean {
  if (!/^[A-Za-z][A-Za-z0-9_+\-/]{1,60}$/.test(value)) return false;
  try {
    formatter(value);
    return true;
  } catch {
    return false;
  }
}

/** The wall clock of `ms` in the zone, expressed as if it were UTC. */
function wallAsUtc(ms: number, timeZone: string): number {
  const p: Record<string, number> = {};
  for (const part of formatter(timeZone).formatToParts(ms)) {
    if (part.type !== 'literal') p[part.type] = Number(part.value);
  }
  return Date.UTC(p.year!, p.month! - 1, p.day!, p.hour!, p.minute!);
}

const DAY = 86_400_000;

/**
 * The instant at which clocks in the zone show `date` (YYYY-MM-DD) plus `minutes` after
 * midnight. Null when that time does not exist (skipped by daylight saving); when it happens
 * twice, the first one.
 */
export function zonedToUtc(date: string, minutes: number, timeZone: string): number | null {
  const wall = Date.parse(`${date}T00:00:00Z`) + minutes * 60_000;
  if (!Number.isFinite(wall)) return null;
  let best: number | null = null;
  // The offsets in force a day before and after cover both sides of a change.
  for (const probe of [wall - DAY, wall + DAY]) {
    const candidate = wall - (wallAsUtc(probe, timeZone) - probe);
    if (wallAsUtc(candidate, timeZone) === wall && (best === null || candidate < best)) {
      best = candidate;
    }
  }
  return best;
}

/**
 * `zonedToUtc` for many times of one day. Asking Intl for every time offered is what makes a
 * large calendar slow, so on a day with no clock change near it the offset is looked up once.
 */
export function dayClock(date: string, timeZone: string): (minutes: number) => number | null {
  const midnight = Date.parse(`${date}T00:00:00Z`);
  const offset = (ms: number) => wallAsUtc(ms, timeZone) - ms;
  const before = offset(midnight - DAY);
  return before === offset(midnight + 2 * DAY)
    ? (minutes) => midnight + minutes * 60_000 - before
    : (minutes) => zonedToUtc(date, minutes, timeZone);
}

/** The local calendar day of an instant, YYYY-MM-DD. */
export function localDate(ms: number, timeZone: string): string {
  return new Date(wallAsUtc(ms, timeZone)).toISOString().slice(0, 10);
}

/** Local "HH:MM" of an instant. */
export function localTime(ms: number, timeZone: string): string {
  return new Date(wallAsUtc(ms, timeZone)).toISOString().slice(11, 16);
}

export const addDays = (date: string, n: number): string =>
  new Date(Date.parse(`${date}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);

export const WEEKDAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const;
export type Weekday = (typeof WEEKDAYS)[number];

export const weekdayOf = (date: string): Weekday =>
  WEEKDAYS[(new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7]!;

/** Money given in hundredths, written the way the language does it. */
export function formatMoney(hundredths: number, currency: string, lang = 'en'): string {
  return new Intl.NumberFormat(lang === 'en' ? 'en-GB' : lang, {
    style: 'currency',
    currency,
    minimumFractionDigits: hundredths % 100 ? 2 : 0,
  }).format(hundredths / 100);
}

/** "Tuesday, 3 March 2027 at 14:30 (Europe/Prague)" */
export function formatWhen(ms: number, timeZone: string, lang = 'en'): string {
  const day = new Intl.DateTimeFormat(lang === 'en' ? 'en-GB' : lang, {
    timeZone,
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(ms);
  const at = lang === 'en' ? ' at ' : ', ';
  return `${day}${at}${localTime(ms, timeZone)} (${timeZone.replace(/_/g, ' ')})`;
}
