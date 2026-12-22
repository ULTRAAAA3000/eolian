/**
 * Facts an old site states plainly: phone and email links, and its structured data. Used when a
 * site is moved here. Prices are left alone: which number is a price of what needs a reader.
 */
import { attrOf, decodeEntities, parseHtml, setAttr, splice, walk, type Splice } from '../html';
import { parseFact, type Fact } from './doc';
import { elementText } from './render';
import { digitsOf } from './doc';

const DAY: Record<string, string> = {
  mo: 'mon',
  tu: 'tue',
  we: 'wed',
  th: 'thu',
  fr: 'fri',
  sa: 'sat',
  su: 'sun',
};
const ORDER = Object.keys(DAY);

/** "Mo-Fr 09:00-18:00" as hours per day; null when written any other way. */
function weekOf(lines: string[]): Record<string, string> | null {
  const week: Record<string, string[]> = {};
  for (const line of lines.flatMap((l) => l.split(/\s*;\s*/)).filter(Boolean)) {
    const m = /^([a-z]{2})(?:\s*-\s*([a-z]{2}))?\s+(\d{1,2}:\d{2})\s*-\s*(\d{1,2}:\d{2})$/i.exec(
      line.trim(),
    );
    const from = m ? ORDER.indexOf(m[1]!.toLowerCase()) : -1;
    const to = m ? ORDER.indexOf((m[2] ?? m[1])!.toLowerCase()) : -1;
    if (from < 0 || to < from) return null;
    for (const d of ORDER.slice(from, to + 1)) (week[DAY[d]!] ??= []).push(`${m![3]}-${m![4]}`);
  }
  const out = Object.fromEntries(Object.entries(week).map(([d, v]) => [d, v.join(', ')]));
  return Object.keys(out).length ? out : null;
}

/** Objects of the page's JSON-LD that describe a business or a person. */
function businesses(json: unknown, out: Record<string, unknown>[] = [], depth = 0) {
  if (Array.isArray(json)) for (const v of json) businesses(v, out, depth + 1);
  else if (json && typeof json === 'object' && depth < 6) {
    const o = json as Record<string, unknown>;
    if (o.telephone || o.openingHours) out.push(o);
    else for (const v of Object.values(o)) businesses(v, out, depth + 1);
  }
  return out;
}

const PER_TYPE = 3;

export function collectFacts(pages: { path: string; html: string }[]): {
  facts: Fact[];
  /** The pages that changed: their contact links are now bound to the facts. */
  pages: { path: string; html: string }[];
} {
  const found = new Map<string, Fact>();
  const byValue = new Map<string, string>();
  const count: Record<string, number> = {};
  const add = (type: Fact['type'], value: string, extra: object = {}): string | null => {
    const key = `${type}:${type === 'phone' ? digitsOf(value).slice(-9) : value.toLowerCase()}`;
    const known = byValue.get(key);
    if (known) return known;
    if ((count[type] ?? 0) >= PER_TYPE) return null;
    const n = count[type] ?? 0;
    const id = n ? `${type}-${n + 1}` : type;
    const label = { phone: 'Phone', email: 'Email', address: 'Address', hours: 'Opening hours' }[
      type as 'phone'
    ];
    try {
      found.set(
        id,
        parseFact({ id, type, label: n ? `${label} ${n + 1}` : label, value, ...extra }),
      );
    } catch {
      return null;
    }
    count[type] = n + 1;
    byValue.set(key, id);
    return id;
  };

  const changed: { path: string; html: string }[] = [];
  for (const page of pages) {
    const changes: Splice[] = [];
    walk(parseHtml(page.html), (el) => {
      if (el.name === 'script' && /ld\+json/i.test(attrOf(el, 'type') ?? '')) {
        let json: unknown;
        try {
          json = JSON.parse(page.html.slice(el.openEnd, el.closeStart));
        } catch {
          return false;
        }
        for (const b of businesses(json)) {
          if (typeof b.telephone === 'string') add('phone', b.telephone.trim());
          if (typeof b.email === 'string') add('email', b.email.replace(/^mailto:/i, '').trim());
          const a = b.address as Record<string, unknown> | string | undefined;
          const address =
            typeof a === 'string'
              ? a
              : a
                ? [a.streetAddress, a.postalCode, a.addressLocality]
                    .filter((x) => typeof x === 'string' && x)
                    .join(', ')
                : '';
          if (address) add('address', address);
          const hours = weekOf(
            [b.openingHours].flat().filter((x): x is string => typeof x === 'string'),
          );
          if (hours) add('hours', 'week', { hours });
        }
        return false;
      }
      const href = el.name === 'a' ? decodeEntities(attrOf(el, 'href') ?? '') : '';
      const tel = /^tel:(.+)$/i.exec(href)?.[1];
      const mail = /^mailto:([^?]+)/i.exec(href)?.[1];
      if (!tel && !mail) return true;
      const text = elementText(page.html, el).replace(/\s+/g, ' ').trim();
      // The number as people read it, when the link text is that number.
      const shown =
        tel && digitsOf(text).slice(-9) === digitsOf(tel).slice(-9) ? text : (tel ?? '').trim();
      const id = tel ? add('phone', shown) : add('email', mail!.trim());
      if (id && el.closed && attrOf(el, 'data-fact') === undefined) {
        changes.push(setAttr(page.html, el, 'data-fact', id));
      }
      return false;
    });
    if (changes.length) changed.push({ path: page.path, html: splice(page.html, changes) });
  }
  return { facts: [...found.values()], pages: changed };
}
