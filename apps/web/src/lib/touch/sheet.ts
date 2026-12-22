/**
 * The styles of the open page as the Design panel knows them: what is saved or on its way.
 * Previews while dragging are not in here, so undo always goes back to before the gesture.
 */
import { WIDE_ONLY, type StyleRule } from '@eolian/core/touch-rules';

type Values = Record<string, string>;
export type Rename = (target: string) => string;

export const renameRules = (rules: StyleRule[], to: Rename): StyleRule[] =>
  rules.map((r) => ({ ...r, target: to(r.target) }));

/** Later values win; one rule per element and screen. */
export function mergeRules(rules: StyleRule[]): StyleRule[] {
  const out = new Map<string, StyleRule>();
  for (const r of rules) {
    const key = `${!!r.phone} ${r.target}`;
    const set = { ...out.get(key)?.set, ...r.set };
    out.set(key, { target: r.target, phone: !!r.phone, set });
  }
  return [...out.values()];
}

export class Sheet {
  #rules = new Map<string, { target: string; phone: boolean; set: Values }>();

  constructor(rules: StyleRule[] = []) {
    this.apply(rules);
  }

  values(target: string, phone: boolean): Values {
    return this.#rules.get(`${phone} ${target}`)?.set ?? {};
  }

  apply(rules: StyleRule[]) {
    for (const r of rules) {
      const phone = !!r.phone;
      const set = { ...this.values(r.target, phone) };
      for (const [p, v] of Object.entries(r.set)) {
        if (v === null) delete set[p];
        else set[p] = v;
      }
      this.#rules.set(`${phone} ${r.target}`, { target: r.target, phone, set });
    }
  }

  /** The rules that take `rules` back. Ask before applying them. */
  inverse(rules: StyleRule[]): StyleRule[] {
    return mergeRules(rules).map((r) => {
      const now = this.values(r.target, !!r.phone);
      return { ...r, set: Object.fromEntries(Object.keys(r.set).map((p) => [p, now[p] ?? null])) };
    });
  }

  /** Rules that remove everything Touch did to an element. */
  clearing(target: string): StyleRule[] {
    return [false, true].flatMap((phone) => {
      const props = Object.keys(this.values(target, phone));
      if (props.length === 0) return [];
      return [{ target, phone, set: Object.fromEntries(props.map((p) => [p, null])) }];
    });
  }

  rename(to: Rename) {
    const old = [...this.#rules.values()];
    this.#rules.clear();
    this.apply(renameRules(old, to));
  }

  /**
   * A change as the person means it. Sizes belong to the kind of screen being looked at, or to
   * all of them; colours and the like are the same everywhere, so an older phone-only value
   * that would hide them goes.
   */
  spread(target: string, set: Values, screen: { narrow: boolean; all: boolean }): StyleRule[] {
    const entries = Object.entries(set);
    const size = Object.fromEntries(entries.filter(([p]) => WIDE_ONLY.test(p)));
    const look = Object.fromEntries(entries.filter(([p]) => !WIDE_ONLY.test(p)));
    const hidden = Object.keys(look).filter((p) => p in this.values(target, true));
    return mergeRules([
      { target, phone: false, set: look },
      { target, phone: true, set: Object.fromEntries(hidden.map((p) => [p, null])) },
      ...(screen.all || !screen.narrow ? [{ target, phone: false, set: size }] : []),
      ...(screen.all || screen.narrow ? [{ target, phone: true, set: size }] : []),
    ]).filter((r) => Object.keys(r.set).length > 0);
  }
}
