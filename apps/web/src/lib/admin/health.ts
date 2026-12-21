import type { JobState } from '@eolian/core';
import { extensionSettingsHealth } from './settings';
import { loadCfConfig, loadGscConfig, type IntegrationEnv } from './integrations';

/**
 * "Is everything configured and alive?" for the System page. Values of secrets are never read
 * into the result: only whether they exist.
 */
export type HealthState = 'ok' | 'warn' | 'bad' | 'off';

export interface HealthItem {
  id: string;
  label: string;
  state: HealthState;
  detail: string;
  /** Where the owner finds the steps (docs/SETUP.md section). */
  hint?: string;
}

const set = (env: Record<string, unknown>, k: string) =>
  typeof env[k] === 'string' ? (env[k] as string).trim() !== '' : Boolean(env[k]);

export const CRON_JOB = 'live_check';

export function cronHealth(jobs: JobState[], now: number): HealthItem {
  const j = jobs.find((x) => x.job === CRON_JOB);
  if (!j) {
    return {
      id: 'cron',
      label: 'Background jobs (cron)',
      state: 'off',
      detail: 'No run recorded yet. The eolian-serve Worker has not reported.',
      hint: 'SETUP 6',
    };
  }
  const ageMin = (now - j.lastRunAt) / 60_000;
  if (ageMin > 15) {
    return {
      id: 'cron',
      label: 'Background jobs (cron)',
      state: 'bad',
      detail: `Last run ${Math.round(ageMin)} minutes ago. The schedule should fire every minute.`,
      hint: 'SETUP 6',
    };
  }
  if (ageMin > 3) {
    return {
      id: 'cron',
      label: 'Background jobs (cron)',
      state: 'warn',
      detail: `Last run ${Math.round(ageMin)} minutes ago.`,
    };
  }
  return {
    id: 'cron',
    label: 'Background jobs (cron)',
    state: 'ok',
    detail: 'Running every minute.',
  };
}

export async function collectHealth(input: {
  env: Record<string, unknown>;
  jobs: JobState[] | null;
  now: number;
  /** Throws when the database is unreachable. */
  pingDb: () => Promise<void>;
  pingFiles: () => Promise<void>;
  totpOn: boolean;
}): Promise<HealthItem[]> {
  const { env, now } = input;
  const out: HealthItem[] = [];
  const probe = async (id: string, label: string, run: () => Promise<void>, hint: string) => {
    try {
      await run();
      out.push({ id, label, state: 'ok', detail: 'Reachable.' });
    } catch (e) {
      out.push({
        id,
        label,
        state: 'bad',
        detail: `Not reachable: ${e instanceof Error ? e.message : 'error'}`,
        hint,
      });
    }
  };
  await probe('d1', 'CMS database (D1)', input.pingDb, 'SETUP 3.1');
  await probe('r2', 'File storage (R2)', input.pingFiles, 'SETUP 3.1');
  out.push(
    set(env, 'WAITLIST_DB')
      ? { id: 'waitlist', label: 'Waitlist database', state: 'ok', detail: 'Bound.' }
      : {
          id: 'waitlist',
          label: 'Waitlist database',
          state: 'bad',
          detail: 'Binding missing: signups answer 503.',
          hint: 'SETUP 3.1',
        },
  );
  out.push(
    set(env, 'RESEND_API_KEY')
      ? { id: 'resend', label: 'Email (Resend)', state: 'ok', detail: 'API key set.' }
      : {
          id: 'resend',
          label: 'Email (Resend)',
          state: 'off',
          detail: 'No key: signups are stored, no emails go out.',
          hint: 'SETUP 4',
        },
  );
  out.push(
    set(env, 'GOOGLE_CLIENT_ID') && set(env, 'GOOGLE_CLIENT_SECRET')
      ? { id: 'google', label: 'Google sign-in', state: 'ok', detail: 'Configured.' }
      : {
          id: 'google',
          label: 'Google sign-in',
          state: 'off',
          detail: 'Not configured: Google sign-in is off.',
          hint: 'SETUP 5',
        },
  );
  out.push(
    set(env, 'TURNSTILE_SITE_KEY') && set(env, 'TURNSTILE_SECRET_KEY')
      ? { id: 'turnstile', label: 'Bot check (Turnstile)', state: 'ok', detail: 'Configured.' }
      : {
          id: 'turnstile',
          label: 'Bot check (Turnstile)',
          state: 'off',
          detail: 'Not configured.',
          hint: 'SETUP 5.1',
        },
  );
  out.push(
    input.totpOn
      ? {
          id: 'totp',
          label: 'Admin second factor',
          state: 'ok',
          detail: 'TOTP required at sign-in.',
        }
      : {
          id: 'totp',
          label: 'Admin second factor',
          state: 'warn',
          detail: 'Password only. Set ADMIN_TOTP_SECRET.',
          hint: 'SETUP 7.3',
        },
  );
  out.push(
    set(env, 'SITES_DOMAIN')
      ? { id: 'sites', label: 'Sites domain', state: 'ok', detail: String(env.SITES_DOMAIN) }
      : {
          id: 'sites',
          label: 'Sites domain',
          state: 'off',
          detail: 'Not set: sites are shown under /s/<slug>/ only.',
          hint: 'SETUP 6',
        },
  );
  out.push(
    set(env, 'CF_API_TOKEN') && set(env, 'CF_SAAS_ZONE_ID') && set(env, 'CUSTOM_DOMAIN_TARGET')
      ? {
          id: 'saas',
          label: 'Custom domains (Cloudflare for SaaS)',
          state: 'ok',
          detail: 'Configured.',
        }
      : {
          id: 'saas',
          label: 'Custom domains (Cloudflare for SaaS)',
          state: 'off',
          detail: 'Not configured: customers cannot connect their own domain.',
          hint: 'SETUP 6.1',
        },
  );
  out.push(
    set(env, 'DOCTOR_KV')
      ? {
          id: 'kv',
          label: 'Site Doctor cache (KV)',
          state: 'ok',
          detail: 'KV bound: cache and limits are shared.',
        }
      : {
          id: 'kv',
          label: 'Site Doctor cache (KV)',
          state: 'warn',
          detail: 'In-memory only: limits reset per Worker instance.',
          hint: 'SETUP 7.2',
        },
  );
  out.push(
    loadGscConfig(env as IntegrationEnv)
      ? { id: 'gsc', label: 'Google Search Console', state: 'ok', detail: 'Configured.' }
      : {
          id: 'gsc',
          label: 'Google Search Console',
          state: 'off',
          detail: 'Not configured: the Traffic page shows setup steps.',
          hint: 'SETUP 7.4',
        },
  );
  out.push(
    loadCfConfig(env as IntegrationEnv)
      ? { id: 'cfa', label: 'Cloudflare traffic analytics', state: 'ok', detail: 'Configured.' }
      : {
          id: 'cfa',
          label: 'Cloudflare traffic analytics',
          state: 'off',
          detail: 'Not configured: the Traffic page shows setup steps.',
          hint: 'SETUP 7.4',
        },
  );
  out.push(...extensionSettingsHealth(env));
  if (input.jobs) out.push(cronHealth(input.jobs, now));
  if (input.jobs) {
    const recentFail = input.jobs.filter(
      (j) => j.lastFailureAt && now - j.lastFailureAt < 24 * 3600_000,
    );
    out.push(
      recentFail.length
        ? {
            id: 'jobfail',
            label: 'Job failures (24 h)',
            state: 'bad',
            detail: recentFail.map((j) => `${j.job}: ${j.lastError ?? 'failed'}`).join('; '),
          }
        : { id: 'jobfail', label: 'Job failures (24 h)', state: 'ok', detail: 'None.' },
    );
  }
  return out;
}
