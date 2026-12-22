import { CoreError, MAX_UPLOAD_BYTES, type Builds, type Core, type Site } from '@eolian/core';
import { clientKey, consume, type RateLimitPolicy } from '../doctor/rate-limit';
import type { KeyValueStore } from '../doctor/store';
import { CREATE_POLICY } from '../cms/mcp';
import { readCapped } from './git';
import { importProblem, importWebsite, problemText, type ImportSource } from './service';

/**
 * POST /api/deploy: publish an archive (request body) or a repository (?git=).
 *  - with "Authorization: Bearer eol_..." the site of that token is updated;
 *  - without it a new unclaimed site is made, and the answer carries its token and claim link.
 *  - an unbuilt project for an owned site is built in the cloud: 202 with a build id, and
 *    GET ?build=<id> (same token) says how it went.
 * No cookies are read, so another site's page cannot act as a signed-in visitor here.
 */

export const DEPLOY_POLICY: RateLimitPolicy = {
  scope: 'site-deploy',
  limit: 60,
  windowSeconds: 3600,
};

export interface DeployDeps {
  core: Core;
  builds?: Builds;
  store: KeyValueStore;
  liveUrl(site: Site): string;
  claimUrl(code: string): string;
  /** Where the owner approves an upload to their site. */
  reviewUrl(site: Site): string;
  notifyApproval?(site: Site, message: string): Promise<void>;
  fetchImpl?: typeof fetch;
}

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body, null, 2), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      ...headers,
    },
  });

export async function handleDeploy(request: Request, deps: DeployDeps): Promise<Response> {
  const q = new URL(request.url).searchParams;
  const asksBuild = request.method === 'GET' && q.has('build');
  if (request.method !== 'POST' && !asksBuild)
    return json(405, { error: 'Use POST.' }, { allow: 'POST' });
  const bearer = /^Bearer\s+(\S+)$/i.exec(request.headers.get('authorization') ?? '')?.[1];
  const site = bearer ? await deps.core.siteForToken(bearer) : null;
  if (bearer && !site)
    return json(401, { error: 'The access token is invalid, expired or revoked.' });

  if (asksBuild) {
    const job = await deps.builds?.get(q.get('build')!);
    if (!site || !job || job.siteId !== site.id) return json(404, { error: 'No such build.' });
    return json(200, {
      status: job.status,
      version: job.version,
      error: job.error,
      log: job.log,
      url: deps.liveUrl(site),
      ...(job.status === 'awaiting_approval' ? { reviewUrl: deps.reviewUrl(site) } : {}),
    });
  }

  const rate = await consume(
    deps.store,
    site ? site.id : clientKey(request),
    site ? DEPLOY_POLICY : CREATE_POLICY,
  );
  if (!rate.allowed) {
    return json(
      429,
      { error: 'Too many uploads. Try again later.' },
      { 'retry-after': String(rate.retryAfter) },
    );
  }

  try {
    const gitUrl = q.get('git');
    let source: ImportSource;
    if (gitUrl) source = { gitUrl };
    else {
      if (Number(request.headers.get('content-length') ?? 0) > MAX_UPLOAD_BYTES) {
        throw new CoreError('limit', `The upload is over ${MAX_UPLOAD_BYTES / 1024 / 1024} MB.`);
      }
      const archive = await readCapped(request.body);
      if (archive.length === 0) {
        throw new CoreError('invalid', 'Send a .zip, .tar or .tar.gz of the site as the body.');
      }
      source = { archive, label: 'an upload' };
    }
    const r = await importWebsite({
      core: deps.core,
      source,
      site: site ?? undefined,
      name: q.get('name') ?? undefined,
      subdir: q.get('subdir') ?? undefined,
      stripExternalScripts: q.get('strip_scripts') === '1',
      author: 'agent',
      fetchImpl: deps.fetchImpl,
      builds: deps.builds,
    });
    if (r.build) {
      return json(202, {
        status: 'building',
        build: r.build,
        message: `Building in the cloud. Ask GET /api/deploy?build=${r.build} with the same token.`,
      });
    }
    const extra =
      r.created && !site
        ? {
            siteToken: await deps.core.issueSiteToken(r.site.id, 'upload'),
            claimUrl: deps.claimUrl(await deps.core.createClaimCode(r.site.id)),
            expiresAt: r.site.expiresAt ? new Date(r.site.expiresAt).toISOString() : null,
          }
        : {};
    if (r.version === null && r.notify) await deps.notifyApproval?.(r.site, r.message);
    const waiting =
      r.version === null
        ? {
            status: 'awaiting_approval',
            reviewUrl: deps.reviewUrl(r.site),
            message: 'Not live yet: the owner of the site has to approve it at reviewUrl.',
          }
        : { status: 'published' };
    return json(r.version === null ? 202 : 200, {
      ...waiting,
      url: deps.liveUrl(r.site),
      version: r.version,
      files: r.files,
      ...extra,
      notes: r.notes,
      skipped: r.skipped,
      warnings: r.warnings,
    });
  } catch (e) {
    const p = importProblem(e);
    const code = e instanceof CoreError ? e.code : 'invalid';
    const status = code === 'limit' ? 413 : code === 'conflict' ? 409 : 422;
    return json(status, {
      error: problemText(p),
      ...(p.build ? { needsBuild: p.build } : {}),
      findings: p.findings,
    });
  }
}
