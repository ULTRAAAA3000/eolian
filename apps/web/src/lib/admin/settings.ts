/**
 * Every setting the extensions need, in one place. The System page and the setup script read
 * this list; docs/SETUP.md section 2.2 is the human version of it. Values are never returned,
 * only whether they are present and well-formed.
 */
import type { HealthItem } from './health';

export interface SettingSpec {
  name: string;
  kind: 'secret' | 'variable';
  /** Worker the value goes to. */
  where: 'eolian' | 'eolian-serve' | 'gladnod' | 'vane';
  required: boolean;
  /** Why it exists, in a few words. */
  purpose: string;
  example: string;
  /** Checks the value; returns an error text, or null when fine. */
  validate?: (value: string) => string | null;
}

const host = (v: string) =>
  /^(?=.{4,253}$)([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/i.test(v)
    ? null
    : 'must be a bare hostname such as eolian.fyi (no https://, no path)';

/** Settings on the Worker `eolian` that decide whether extensions work. */
export const EXTENSION_SETTINGS: SettingSpec[] = [
  {
    name: 'EXTENSIONS_SECRET',
    kind: 'secret',
    where: 'eolian',
    required: true,
    purpose: 'seals the keys of connected services (also needed on eolian-serve)',
    example: 'output of: node scripts/extensions-setup.mjs',
    validate: (v) => (v.length >= 24 ? null : 'shorter than 24 characters'),
  },
  {
    name: 'SITES_DOMAIN',
    kind: 'variable',
    where: 'eolian',
    required: true,
    purpose: 'Gladnod binds the banner to name.<domain>',
    example: 'eolian.fyi',
    validate: host,
  },
];

export function extensionSettingsHealth(env: Record<string, unknown>): HealthItem[] {
  return EXTENSION_SETTINGS.map((s) => {
    const raw = env[s.name];
    const value = typeof raw === 'string' ? raw.trim() : '';
    const base = { id: `ext:${s.name}`, label: `Extensions: ${s.name}`, hint: 'SETUP 2.2' };
    if (!value) {
      return {
        ...base,
        state: s.required ? 'bad' : 'off',
        detail: `Not set (${s.kind}, Worker ${s.where}): ${s.purpose}. Example: ${s.example}.`,
      } as HealthItem;
    }
    const problem = s.validate?.(value) ?? null;
    return problem
      ? ({ ...base, state: 'bad', detail: `Set, but ${problem}.` } as HealthItem)
      : ({ ...base, state: 'ok', detail: 'Set.' } as HealthItem);
  });
}
