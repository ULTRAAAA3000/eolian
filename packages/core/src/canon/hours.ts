/** Opening hours in words, in the language of the page. */
import { WEEKDAYS, type Weekday } from '../booking/time';
import { clockText } from '../booking/config';
import type { Fact } from './doc';

export const safeLocale = (lang: string) => {
  try {
    return Intl.DateTimeFormat.supportedLocalesOf(lang).length ? lang : 'en';
  } catch {
    return 'en';
  }
};

const CLOSED: Record<string, string> = {
  en: 'Closed',
  cs: 'Zavřeno',
  sk: 'Zatvorené',
  de: 'Geschlossen',
  fr: 'Fermé',
  es: 'Cerrado',
  it: 'Chiuso',
  pl: 'Zamknięte',
  ru: 'Закрыто',
  uk: 'Зачинено',
};

const span = (list: [number, number][]) =>
  list.map(([a, b]) => `${clockText(a)}–${clockText(b)}`).join(', ');

/** "Mon–Fri 09:00–18:00, Sat 10:00–14:00" in the page's language, or the hours of one day. */
export function formatHours(fact: Fact, lang: string, day?: string): string {
  const week = fact.hours ?? {};
  if (day && (WEEKDAYS as readonly string[]).includes(day)) {
    const list = week[day as Weekday];
    return list ? span(list) : (CLOSED[lang.slice(0, 2)] ?? '—');
  }
  const names = new Intl.DateTimeFormat(safeLocale(lang), { weekday: 'short', timeZone: 'UTC' });
  // 2024-01-01 was a Monday.
  const name = (i: number) => names.format(new Date(Date.UTC(2024, 0, 1 + i))).replace(/\.$/, '');
  const out: string[] = [];
  let from = 0;
  for (let i = 1; i <= WEEKDAYS.length; i++) {
    const here = span(week[WEEKDAYS[from]!] ?? []);
    if (i < WEEKDAYS.length && span(week[WEEKDAYS[i]!] ?? []) === here) continue;
    if (here) out.push(`${i - 1 > from ? `${name(from)}–${name(i - 1)}` : name(from)} ${here}`);
    from = i;
  }
  return out.join(', ');
}
