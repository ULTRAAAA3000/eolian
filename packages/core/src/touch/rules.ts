/**
 * Eolian Touch: what a visual edit may say. The same limits apply to the person's own gestures
 * and to a model's answer, so a model can never write markup, scripts or remote addresses
 * into a site: only the properties below, on elements addressed by a structural selector.
 */

export interface StyleRule {
  /** Selector made by the preview picker, see `isTarget`. */
  target: string;
  /** Apply on narrow screens only. */
  phone?: boolean;
  /** Property to value; null removes an earlier Touch value. */
  set: Record<string, string | null>;
}

export const PHONE_QUERY = '(max-width: 640px)';
export const WIDE_QUERY = '(min-width: 641px)';
/** Sizes made for a wide screen are not applied to phones; colours and the like are. */
export const WIDE_ONLY =
  /^(?:(?:font-size|letter-spacing|width|max-width|height|min-height|padding|margin|gap|row-gap|column-gap|grid-template-columns|grid-column|flex-direction)(?:-|$)|(?:flex|box-sizing|aspect-ratio)$)/;
export const MAX_RULES_PER_EDIT = 20;
/** A save can carry several gestures made while the one before it was on its way. */
export const MAX_RULES_PER_SAVE = 200;

export const PROPERTIES: ReadonlySet<string> = new Set(
  [
    'color -webkit-text-fill-color background-color background-image font-family font-size font-weight font-style line-height letter-spacing',
    'text-align text-transform text-decoration margin margin-top margin-right margin-bottom margin-left',
    'padding padding-top padding-right padding-bottom padding-left gap row-gap column-gap',
    'width max-width height min-height box-sizing flex border-radius border-color border-width border-style',
    'box-shadow opacity order display flex-direction flex-wrap justify-content align-items',
    'align-self justify-self grid-template-columns grid-column object-fit aspect-ratio',
  ]
    .join(' ')
    .split(' '),
);

/**
 * How an element is addressed. `data-eolian` is the lasting name Touch writes into the page: it
 * survives moved and added blocks. `data-eol-at` exists only in the editing frame (its number in
 * the source, see anchor.ts) and is never stored. The structural form is for elements made by
 * scripts, and for pages edited before `data-eolian` existed.
 */
const TARGET =
  /^(?:\[data-eolian="[a-z0-9]{1,12}"\]|\[data-eol-at="\d{1,6}"\]|#[A-Za-z][\w-]{0,63}|body(?: > [a-z][a-z0-9-]{0,31}:nth-of-type\([1-9]\d{0,3}\)){0,24})$/;

export function isTarget(target: unknown): target is string {
  return typeof target === 'string' && TARGET.test(target);
}

/** A value may not leave its declaration, load anything or hide from the checks. */
export function isValue(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.length <= 160 &&
    /^[#A-Za-z0-9 .,%()+*/_-]+$/.test(value) &&
    !/\/\*|\*\/|url\s*\(|image-set|expression|src\s*\(/i.test(value)
  );
}

/** Keep the valid part of untrusted input; anything else is reported, never applied. */
export function cleanRules(
  input: unknown,
  max = MAX_RULES_PER_EDIT,
): { rules: StyleRule[]; rejected: string[] } {
  const rules: StyleRule[] = [];
  const rejected: string[] = [];
  if (!Array.isArray(input)) return { rules, rejected: ['not a list of rules'] };
  for (const raw of input.slice(0, max)) {
    const r = (raw ?? {}) as Record<string, unknown>;
    if (!isTarget(r.target) || typeof r.set !== 'object' || r.set === null) {
      rejected.push('unknown element');
      continue;
    }
    const set: Record<string, string | null> = {};
    for (const [prop, value] of Object.entries(r.set as Record<string, unknown>)) {
      if (PROPERTIES.has(prop) && (value === null || isValue(value))) set[prop] = value;
      else rejected.push(prop.slice(0, 40));
    }
    if (Object.keys(set).length > 0)
      rules.push({ target: r.target, ...(r.phone === true ? { phone: true } : {}), set });
  }
  if (input.length > max) rejected.push('too many rules');
  return { rules, rejected };
}
