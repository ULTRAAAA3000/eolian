import { dohTxt, type EngineDeps } from '@eolian/core';
import type { CmsRuntime } from '../cms/runtime';
import { consume, type RateLimitPolicy } from '../doctor/rate-limit';
import { getDoctorDeps } from '../doctor/runtime';
import { guardedDownload } from './net';
import { browserRender } from './render';

/** Looks at strangers' sites are free and need no proof, so they are counted. */
export const SCAN_POLICY: RateLimitPolicy = { scope: 'tp-scan', limit: 10, windowSeconds: 3600 };
export const START_POLICY: RateLimitPolicy = { scope: 'tp-start', limit: 20, windowSeconds: 3600 };
export const SHOT_POLICY: RateLimitPolicy = { scope: 'tp-shot', limit: 60, windowSeconds: 3600 };

export const allowed = async (accountId: string, policy: RateLimitPolicy) =>
  (await consume(getDoctorDeps().store, accountId, policy)).allowed;

const hostOf = (origin: string) => new URL(origin).hostname;

/** Null when this server has no browser to copy with. */
export function transplantDeps(cms: CmsRuntime): EngineDeps | null {
  if (!cms.browser) return null;
  const own = [hostOf(cms.origin), hostOf(cms.dashOrigin), cms.sitesDomain ?? ''].filter(Boolean);
  return {
    core: cms.core,
    download: guardedDownload({ ownHosts: own }),
    lookupTxt: dohTxt(),
    render: browserRender(cms.browser, own),
    formUrl: (site, name) => `${cms.origin}/f/${site.slug}/${name}`,
  };
}
