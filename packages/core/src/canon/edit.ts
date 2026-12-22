/** The owner retypes a bound price on the page: that is a new price everywhere. */
import { CoreError } from '../errors';
import { parseHtml } from '../html';
import { applyRegionEdits, type RegionEdit } from '../pages';
import { parseAmount, parseFact, type CanonDoc, type Fact } from './doc';
import {
  bindings,
  elementText,
  fillFacts,
  fitsCurrency,
  NUMBER,
  pageLang,
  textIn,
  valueIn,
} from './render';

const numbers = (s: string) => s.match(new RegExp(NUMBER, 'g'))?.length ?? 0;

const words = (s: string) => s.replace(/\s+/g, ' ').trim();

export function factChanges(html: string, edits: RegionEdit[], doc: CanonDoc, now: number): Fact[] {
  const shown = fillFacts(html, doc, { now, keepExpired: true, keepShape: true });
  const edited = applyRegionEdits(shown, edits);
  const read = (src: string) =>
    bindings(parseHtml(src)).map(({ el, id }) => ({ id, text: words(elementText(src, el)) }));
  const before = read(shown);
  const after = read(edited);
  // A bound place was removed or added: nothing can be matched, so no fact changes.
  if (before.length !== after.length) return [];
  const lang = pageLang(parseHtml(html), '');
  const out = new Map<string, Fact>();
  after.forEach((now_, i) => {
    const was = before[i]!;
    if (now_.id !== was.id || now_.text === was.text || !now_.text) return;
    const fact = doc.facts.find((f) => f.id === now_.id);
    if (!fact) return;
    if (fact.type === 'hours') {
      throw new CoreError('invalid', `Change ${fact.label} on the Facts card, not on the page.`);
    }
    let next: Fact;
    if (fact.type === 'price') {
      const n = valueIn(fact, now_.text);
      const amount = n ? parseAmount(n) : null;
      if (amount === null) throw new CoreError('invalid', `${fact.label} needs a number.`);
      // Only the wording around the number changed.
      if (amount === Number(fact.value) && fitsCurrency(now_.text, fact.currency!)) return;
      // The new price is live at once, so nothing about it may be a guess.
      if (numbers(now_.text) !== numbers(was.text) || !fitsCurrency(now_.text, fact.currency!))
        throw new CoreError(
          'invalid',
          `${fact.label} is one number in ${fact.currency}. To change more than the number, use the Facts card.`,
        );
      next = parseFact({ ...fact, value: String(amount) });
    } else if (fact.type === 'phone' || fact.type === 'email') {
      const value = valueIn(fact, now_.text);
      // "Call us" became "Ring us": the words of a link, not the number.
      if (!value || value === valueIn(fact, was.text)) return;
      next = parseFact({ ...fact, value });
    } else if (fact.i18n && textIn(fact, lang) !== fact.value) {
      const key = fact.i18n[lang] !== undefined ? lang : lang.slice(0, 2);
      next = parseFact({ ...fact, i18n: { ...fact.i18n, [key]: now_.text } });
    } else {
      next = parseFact({ ...fact, value: now_.text });
    }
    const other = out.get(fact.id);
    if (other && JSON.stringify(other) !== JSON.stringify(next))
      throw new CoreError('invalid', `${fact.label} got two different values. Pick one.`);
    out.set(fact.id, next);
  });
  return [...out.values()];
}
