import { CoreError } from './errors';
import type { Runtime, SqlDatabase } from './ports';

/**
 * Every limit the owner can change in /admin/limits. The values here are the defaults of the free
 * beta; a changed value is a row in platform_limits and applies to the next request.
 */

export interface AccountLimits {
  sites: number;
  /** All stored bytes of the account's sites: live files, version history and drafts. */
  storageBytes: number;
  /** Form messages accepted per calendar month (UTC), across all sites. */
  formMessagesPerMonth: number;
  /** One picture, after cleaning. The dashboard shrinks photos in the browser first. */
  pictureBytes: number;
  picturesPerSite: number;
  /** All files of one version of a site. */
  siteBytes: number;
  /** Everything stored for a site nobody owns yet, history included. */
  unclaimedSiteBytes: number;
  /** New file contents per owner per day (UTC), so uploading and deleting cannot go on forever. */
  uploadBytesPerDay: number;
  /** The fuse against many accounts: uploads stop when all sites together reach it. */
  platformStorageBytes: number;
  /** Versions one site can get in 24 hours; each one adds rows to the shared database. */
  publishesPerSitePerDay: number;
  /** Sites made without an account, by everyone together. Signed-in people are not counted. */
  unclaimedSitesPerHour: number;
}

const MB = 1024 * 1024;
const GB = 1024 * MB;

export const BETA_LIMITS: AccountLimits = {
  sites: 5,
  storageBytes: GB,
  formMessagesPerMonth: 500,
  pictureBytes: 5 * MB,
  picturesPerSite: 300,
  siteBytes: 50 * MB,
  unclaimedSiteBytes: 100 * MB,
  uploadBytesPerDay: 300 * MB,
  platformStorageBytes: 50 * GB,
  publishesPerSitePerDay: 100,
  unclaimedSitesPerHour: 200,
};

export interface LimitField {
  key: keyof AccountLimits;
  label: string;
  help: string;
  /** Bytes per unit shown in the form; 1 for plain counts. */
  unit: number;
  unitName: '' | 'MB' | 'GB';
  min: number;
  max: number;
}

const field = (
  key: keyof AccountLimits,
  label: string,
  unitName: LimitField['unitName'],
  min: number,
  max: number,
  help: string,
): LimitField => ({
  key,
  label,
  help,
  unitName,
  unit: unitName === 'GB' ? GB : unitName === 'MB' ? MB : 1,
  min,
  max,
});

export const LIMIT_FIELDS: LimitField[] = [
  field(
    'pictureBytes',
    'One picture',
    'MB',
    0.5,
    10,
    'Stored size. The dashboard shrinks photos to 2400 px before upload, usually under 1 MB. Imports of whole sites never take files over 5 MB.',
  ),
  field('picturesPerSite', 'Pictures per site', '', 10, 500, 'A site has at most 500 files.'),
  field('siteBytes', 'One site', 'MB', 5, 100, 'All files of one version.'),
  field(
    'storageBytes',
    'One account',
    'GB',
    0.1,
    50,
    'All sites, with version history and drafts.',
  ),
  field(
    'unclaimedSiteBytes',
    'Unclaimed site',
    'MB',
    10,
    500,
    'With history, until it is claimed.',
  ),
  field(
    'uploadBytesPerDay',
    'Uploaded per day',
    'MB',
    20,
    5000,
    'New content per account or unclaimed site, deleted or not.',
  ),
  field(
    'platformStorageBytes',
    'All of Eolian',
    'GB',
    1,
    10_000,
    'New uploads stop for everyone at this total. R2 costs about $0.015 per GB a month.',
  ),
  field(
    'publishesPerSitePerDay',
    'Versions per site a day',
    '',
    10,
    2000,
    'Publishes and restores. Stops a script from filling the shared database.',
  ),
  field(
    'unclaimedSitesPerHour',
    'Unclaimed sites an hour',
    '',
    10,
    10_000,
    'All visitors together. A fuse against mass sign-ups; signed-in people are not affected.',
  ),
  field('sites', 'Sites per account', '', 1, 100, 'Existing sites stay when you lower it.'),
  field('formMessagesPerMonth', 'Form messages a month', '', 10, 100_000, 'Per account.'),
];

export function createLimits(db: SqlDatabase, rt: Runtime, defaults: AccountLimits) {
  async function current(): Promise<AccountLimits> {
    const rows = (
      await db
        .prepare(`SELECT key, value FROM platform_limits`)
        .all<{ key: string; value: number }>()
    ).results;
    const out = { ...defaults };
    for (const r of rows) {
      if (Object.hasOwn(out, r.key)) out[r.key as keyof AccountLimits] = r.value;
    }
    return out;
  }

  /** `values` are in each field's unit, as typed in the form. Nothing is saved if one is wrong. */
  async function save(values: Record<string, unknown>): Promise<void> {
    const next: [keyof AccountLimits, number][] = LIMIT_FIELDS.map((f) => {
      const n = Number(String(values[f.key] ?? '').replace(',', '.'));
      const whole = f.unit === 1 && !Number.isInteger(n);
      if (!(n >= f.min && n <= f.max) || whole) {
        throw new CoreError(
          'invalid',
          `${f.label}: enter a ${f.unit === 1 ? 'whole ' : ''}number from ${f.min} to ${f.max}${f.unitName && ` ${f.unitName}`}.`,
        );
      }
      return [f.key, Math.round(n * f.unit)];
    });
    const now = rt.now();
    await db.batch(
      next.map(([key, value]) =>
        value === defaults[key]
          ? db.prepare(`DELETE FROM platform_limits WHERE key = ?`).bind(key)
          : db
              .prepare(
                `INSERT INTO platform_limits (key, value, updated_at) VALUES (?1, ?2, ?3)
                 ON CONFLICT (key) DO UPDATE SET value = ?2, updated_at = ?3`,
              )
              .bind(key, value, now),
      ),
    );
  }

  return { current, save };
}
