/** Facts as search engines and assistants get them: through site.json's business data and llms.txt. */
import { WEEKDAYS } from '../booking/time';
import { clockText } from '../booking/config';
import { currentFacts, factText, type CanonDoc, type Fact } from './doc';

const DAYS = { mon: 'Mo', tue: 'Tu', wed: 'We', thu: 'Th', fri: 'Fr', sat: 'Sa', sun: 'Su' };

/** schema.org openingHours: "Mo-Fr 09:00-18:00". */
function openingHours(fact: Fact): string[] {
  const groups: { from: number; to: number; list: [number, number][] }[] = [];
  WEEKDAYS.forEach((day, i) => {
    const list = fact.hours?.[day];
    if (!list) return;
    const last = groups[groups.length - 1];
    if (last && last.to === i - 1 && JSON.stringify(last.list) === JSON.stringify(list))
      last.to = i;
    else groups.push({ from: i, to: i, list });
  });
  return groups.flatMap((g) => {
    const days = DAYS[WEEKDAYS[g.from]!] + (g.to > g.from ? `-${DAYS[WEEKDAYS[g.to]!]}` : '');
    return g.list.map(([a, b]) => `${days} ${clockText(a)}-${clockText(b)}`);
  });
}

/** The fact that speaks for the whole business: the one named like its type, else the first. */
const main = (facts: Fact[], type: Fact['type']) =>
  facts.find((f) => f.type === type && f.id === type) ?? facts.find((f) => f.type === type);

/** site.json with the confirmed contacts and hours in "business", whatever the file says. */
export function withBusinessFacts(siteJson: string | null, doc: CanonDoc, now: number): string {
  let json: Record<string, unknown>;
  try {
    json = JSON.parse(siteJson ?? '{}') as Record<string, unknown>;
    if (!json || typeof json !== 'object' || Array.isArray(json)) return siteJson ?? '{}';
  } catch {
    return siteJson ?? '{}';
  }
  const facts = currentFacts(doc, now);
  const business: Record<string, unknown> = {};
  const phone = main(facts, 'phone');
  const email = main(facts, 'email');
  const address = main(facts, 'address');
  const hours = main(facts, 'hours');
  if (phone) business.telephone = phone.value;
  if (email) business.email = email.value;
  if (address) business.address = address.value;
  if (hours) business.openingHours = openingHours(hours);
  if (!Object.keys(business).length) return siteJson ?? '{}';
  const own = json.business;
  json.business = {
    ...(own && typeof own === 'object' && !Array.isArray(own) ? own : {}),
    ...business,
  };
  return JSON.stringify(json);
}

/** The other confirmed facts (prices, terms, further contacts), one line each. */
export function factLines(doc: CanonDoc, now: number): string[] {
  const facts = currentFacts(doc, now);
  const already = new Set(
    (['phone', 'email', 'address', 'hours'] as const).map((t) => main(facts, t)?.id),
  );
  return facts
    .filter((f) => !already.has(f.id))
    .slice(0, 100)
    .map(
      (f) =>
        `- ${f.label.replace(/[[\]\n]/g, ' ')}: ${factText(f).slice(0, 300)}${f.until ? ` (until ${f.until})` : ''}`,
    );
}
