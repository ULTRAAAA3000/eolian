/** The owner's forms on the Facts card. Every caller has checked the session and the site. */
import {
  CoreError,
  factIdFrom,
  FACT_TYPES,
  WEEKDAYS,
  type CanonDoc,
  type Core,
  type FactType,
} from '@eolian/core';

const text = (form: FormData, key: string) => String(form.get(key) ?? '').trim();

export function factFromForm(form: FormData, doc: CanonDoc): Record<string, unknown> {
  const current = doc.facts.find((f) => f.id === text(form, 'id'));
  const type: FactType | undefined =
    current?.type ?? FACT_TYPES.find((t) => t === text(form, 'type'));
  if (!type) throw new CoreError('invalid', 'Choose what kind of fact this is.');
  const label = text(form, 'label') || current?.label || '';
  if (!label) throw new CoreError('invalid', 'Give the fact a name, such as "Haircut".');
  const ids = doc.facts.map((f) => f.id);
  return {
    ...current,
    id: current?.id ?? factIdFrom(type, label, ids),
    type,
    label,
    value: type === 'hours' ? '' : text(form, 'value'),
    currency: text(form, 'currency'),
    hours: Object.fromEntries(WEEKDAYS.map((d) => [d, text(form, `hours-${d}`)])),
    until: text(form, 'until'),
    ...(current?.i18n
      ? {
          i18n: Object.fromEntries(
            Object.keys(current.i18n).map((lang) => [lang, text(form, `i18n-${lang}`)]),
          ),
        }
      : {}),
  };
}

export function ruleFromForm(form: FormData): Record<string, unknown> {
  const kind = text(form, 'kind');
  const words = text(form, 'words');
  if (kind === 'ban') {
    return {
      kind,
      words,
      phrases: text(form, 'phrases')
        .split(/[,\n]/)
        .map((p) => p.trim())
        .filter(Boolean),
    };
  }
  if (kind === 'require') {
    const what = text(form, 'require');
    return what.startsWith('fact:')
      ? { kind, words, fact: what.slice(5) }
      : { kind, words, text: text(form, 'phrase') };
  }
  return { kind: 'note', words };
}

/** Runs one action of the card. Returns the word for the notice. */
export async function canonAction(
  core: Core,
  siteId: string,
  action: string,
  form: FormData,
): Promise<string> {
  const doc = (await core.getCanon(siteId))?.doc ?? { timezone: 'UTC', facts: [], rules: [] };
  if (action === 'confirm' || action === 'discard') {
    const accept = action === 'confirm' ? form.getAll('accept').map(String) : [];
    await core.resolveCanonProposal(siteId, accept, Number(text(form, 'seen')));
    return action === 'confirm' ? 'confirmed' : 'discarded';
  }
  if (action === 'fact') {
    const zone = text(form, 'timezone');
    if (zone && zone !== doc.timezone) await core.setCanonTimezone(siteId, zone);
    await core.setFact(siteId, factFromForm(form, doc));
    return 'saved';
  }
  if (action === 'remove-fact') {
    await core.removeFact(siteId, text(form, 'id'));
    return 'removed';
  }
  if (action === 'rule') {
    await core.setRule(siteId, ruleFromForm(form));
    return 'rule';
  }
  if (action === 'remove-rule') {
    await core.removeRule(siteId, text(form, 'id'));
    return 'rule-removed';
  }
  if (action === 'zone') {
    await core.setCanonTimezone(siteId, text(form, 'timezone'));
    return 'saved';
  }
  throw new CoreError('invalid', 'Unknown action.');
}
