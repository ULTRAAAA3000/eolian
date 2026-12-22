import { claimCodeFrom } from '../auth/next';
import { notSignedIn } from './handoff';
import {
  CoreError,
  callTool,
  toolList,
  type Core,
  type Site,
  type ToolContext,
} from '@eolian/core';
import type { Mailer } from '../waitlist/mailer';
import { renderApprovalEmail } from './approval-email';
import { compare, type BrowserBinding } from './screenshot';
import { liveUrl, previewUrl, reviewUrl } from './urls';
import type { McpExtension } from '../doctor/mcp';
import { consume, type RateLimitPolicy } from '../doctor/rate-limit';
import type { KeyValueStore } from '../doctor/store';

/**
 * Mounts the core's agent tools on the MCP endpoint and adds authentication.
 *
 * Two access models (docs/core-architecture.md, section 7):
 *  - /mcp: a site token (`eol_...`). `site_create` mints one for an anonymous site; every other
 *    tool needs it, as `Authorization: Bearer <token>` or as the `site_token` argument (chat
 *    connectors cannot change headers mid-conversation). The owner claims the site by link.
 *  - /mcp/account: an OAuth access token. Tools work on the account's sites, no site token, and
 *    `site_add` brings in a site that was published anonymously.
 */

export const CREATE_POLICY: RateLimitPolicy = {
  scope: 'site-create',
  limit: 5,
  windowSeconds: 3600,
};

/** Signed-in agents: per account, not per address (all hosted agents share a few addresses). */
export const ACCOUNT_CREATE_POLICY: RateLimitPolicy = {
  scope: 'site-create-account',
  limit: 30,
  windowSeconds: 3600,
};

const SITE_ADD = {
  name: 'site_add',
  title: 'Add an unclaimed site to the account',
  description:
    'Attach a site that was published without an account to the signed-in account, so it appears in the dashboard and is not deleted. Pass its claim link, or the site_token that site_create returned.',
  inputSchema: {
    type: 'object',
    properties: {
      claim_link: { type: 'string', description: 'Link like https://.../claim?c=clm_...' },
      site_token: { type: 'string', description: 'Access token that starts with "eol_".' },
    },
    additionalProperties: false,
  },
  annotations: {
    readOnlyHint: false,
    destructiveHint: false,
    openWorldHint: false,
    idempotentHint: true,
  },
};

const TOKEN_PROP = {
  type: 'string',
  description: 'Access token returned by site_create (starts with "eol_"). Required.',
};

const fail = (text: string) => ({ content: [{ type: 'text', text }], isError: true });

const bearer = (request: Request) =>
  /^Bearer\s+(\S+)$/i.exec(request.headers.get('authorization') ?? '')?.[1];

/** Pictures are rendered on a shared, metered browser. */
export const SCREENSHOT_POLICY: RateLimitPolicy = {
  scope: 'screenshot',
  limit: 20,
  windowSeconds: 3600,
};

export interface CmsMcpDeps {
  core: Core;
  /** Public origin of the site, e.g. https://eolian.app */
  origin: string;
  /** Origin of the account area; claim links point there. Default: origin. */
  dashOrigin?: string;
  /** When set, published sites live at https://<slug>.<sitesDomain>/ (served by apps/serve). */
  sitesDomain?: string;
  store: KeyValueStore;
  /** Sends the "waiting for your OK" email. Without it the agent's review link is the only way. */
  mailer?: Mailer;
  /** Cloudflare Browser Run; absent: previews come without screenshots. */
  browser?: BrowserBinding;
  createPolicy?: RateLimitPolicy;
  /** True on /mcp/account: tools are described for a signed-in agent. */
  accountMode?: boolean;
}

export function createCmsExtension(deps: CmsMcpDeps): McpExtension {
  const policy = deps.createPolicy ?? CREATE_POLICY;
  const siteUrl = (s: Site) => liveUrl(deps, s);

  async function notifyApproval(site: Site, message: string) {
    if (!deps.mailer) return;
    try {
      const to = await deps.core.ownerEmail(site.id);
      if (!to) return;
      const mail = renderApprovalEmail({
        siteName: site.name,
        message,
        url: reviewUrl(deps, site),
        siteUrl: deps.origin,
      });
      await deps.mailer.send({
        ...mail,
        to,
        idempotencyKey: `approve-${site.id}-${Math.floor(Date.now() / 3_600_000)}`,
      });
    } catch (e) {
      // The request is filed either way and the agent hands over the link.
      console.error('approval email failed', e);
    }
  }

  async function screenshot(
    site: Site,
    urls: { before: string | null; after: string },
    device: 'phone' | 'desktop',
  ) {
    const rate = await consume(deps.store, site.id, SCREENSHOT_POLICY);
    if (!rate.allowed) return { error: 'No screenshot: too many in the last hour.' };
    return compare(deps.browser!, urls, device);
  }

  const anonymousTools = toolList().map((t) => {
    if (t.name === 'site_create') return t;
    const schema = t.inputSchema as { properties?: Record<string, unknown>; required?: string[] };
    return {
      ...t,
      inputSchema: {
        ...schema,
        properties: { site_token: TOKEN_PROP, ...schema.properties },
      },
    };
  });

  // A signed-in agent works on the account's sites: no site tokens and nothing to claim, except
  // that it can bring in a site published earlier without an account.
  const tools = deps.accountMode
    ? [...toolList().filter((t) => t.name !== 'site_claim_link'), SITE_ADD]
    : anonymousTools;

  return {
    tools,
    ...(deps.accountMode ? { serverInfo: { name: 'eolian', title: 'Eolian' } } : {}),
    instructions: deps.accountMode
      ? 'Eolian CMS, signed in: site_create makes a site in the user\'s account; it appears in their dashboard at once. Write files with draft_write, run draft_check, show the draft with draft_preview, then publish. publish normally answers "awaiting_approval": give the user the review link, and report the site as updated only when publish_status says it was published. With several sites pass "site" (id or slug). A site published earlier without an account is added with site_add.'
      : 'Eolian CMS: create a site with site_create (returns an access token), write files with draft_write, run draft_check, then publish. Pass the token as site_token in every later call. Show the draft with draft_preview before publishing. If publish answers "awaiting_approval" (the site has an owner), give the user the review link and wait for publish_status. After publishing always give the user both the live address and the claim link from the result: opening the claim link puts the site in their dashboard, otherwise it is deleted after 48 hours. This connection is not signed in: it cannot edit sites that are already in someone\'s account. For those, tell the person to replace this connector with /mcp/account.',
    async call(name, rawArgs, request, client) {
      const result = await handle(name, rawArgs, request, client);
      // Usage counter for the owner admin panel; must never affect the call itself.
      await deps.core.admin
        .recordMcpCall(name, !(result as { isError?: boolean }).isError)
        .catch(() => undefined);
      return result;
    },
  };

  async function addSite(accountId: string, link: unknown, token: unknown) {
    let code = typeof link === 'string' ? claimCodeFrom(link) : null;
    if (!code && typeof token === 'string') {
      const site = await deps.core.siteForToken(token);
      if (site?.accountId === accountId) return added(site);
      if (site?.status === 'anonymous') code = await deps.core.createClaimCode(site.id);
    }
    if (!code) return fail('Pass a valid claim_link, or the site_token of an unclaimed site.');
    try {
      return added(await deps.core.claimSite(code, accountId));
    } catch (e) {
      if (!(e instanceof CoreError)) throw e;
      const mine = await deps.core.claimedSiteOf(code, accountId);
      return mine ? added(mine) : fail(e.message);
    }
  }

  function added(site: Site) {
    const message = `"${site.name}" is in the account and in the dashboard. It will not be deleted.\nLive: ${siteUrl(site)}`;
    return {
      content: [{ type: 'text', text: message }],
      structuredContent: {
        message,
        site: { id: site.id, slug: site.slug, status: site.status, url: siteUrl(site) },
      },
    };
  }

  async function handle(
    name: string,
    rawArgs: Record<string, unknown>,
    request: Request,
    client: string,
  ) {
    const { site_token, ...args } = rawArgs;

    // 1. OAuth access token (account mode). 2. Site token. 3. Nothing (anonymous site_create only).
    const bearerToken = bearer(request);
    const access = await deps.core.verifyAccess(
      bearerToken?.startsWith('eoa_') ? bearerToken : undefined,
    );
    const token = typeof site_token === 'string' ? site_token : bearerToken;

    let authed: Site | null = null;
    if (access) {
      // resolved per call from the account's sites; nothing to do here
    } else if (name !== 'site_create') {
      if (!token) {
        return {
          content: [
            {
              type: 'text',
              text: `Missing "site_token". ${notSignedIn(deps.origin)}`,
            },
          ],
          isError: true,
        };
      }
      authed = await deps.core.siteForToken(token);
      if (!authed) {
        return {
          content: [
            {
              type: 'text',
              text: `The access token is invalid, revoked or the site has expired. ${notSignedIn(deps.origin)}`,
            },
          ],
          isError: true,
        };
      }
    } else {
      const rate = await consume(deps.store, client, policy);
      if (!rate.allowed) {
        return {
          content: [
            {
              type: 'text',
              text: `Too many sites created from this address. Try again in ${Math.ceil(rate.retryAfter / 60)} minutes.`,
            },
          ],
          isError: true,
        };
      }
    }

    if (access && (name === 'site_create' || name === SITE_ADD.name)) {
      if (access.siteId)
        return fail('This connection is limited to one site, so it cannot add others.');
      const rate = await consume(deps.store, access.accountId, ACCOUNT_CREATE_POLICY);
      if (!rate.allowed)
        return fail(
          `Too many sites added in a short time. Try again in ${Math.ceil(rate.retryAfter / 60)} minutes.`,
        );
    }
    if (access && name === SITE_ADD.name) {
      return addSite(access.accountId, rawArgs.claim_link, site_token);
    }

    const ctx: ToolContext = {
      core: deps.core,
      accountId: access?.accountId,
      async resolveSite(ref) {
        if (access) {
          const mine = await deps.core.listSitesForAccount(access.accountId);
          const allowed = access.siteId ? mine.filter((s) => s.id === access.siteId) : mine;
          if (ref) {
            const hit = allowed.find((s) => s.id === ref || s.slug === ref);
            return hit ?? { error: 'That site is not available to this connection.' };
          }
          if (allowed.length === 1) return allowed[0]!;
          return {
            error:
              allowed.length === 0
                ? 'There are no sites yet. Create one with site_create.'
                : `Several sites are available; pass "site" (id or slug). Options: ${allowed
                    .slice(0, 20)
                    .map((s) => `${s.name} (${s.id})`)
                    .join(', ')}`,
          };
        }
        if (authed && (!ref || ref === authed.id || ref === authed.slug)) return authed;
        return { error: 'This token does not give access to that site.' };
      },
      notifyApproval,
      ...(deps.browser ? { screenshot } : {}),
      urls: {
        live: siteUrl,
        preview: async (s) => previewUrl(deps, await deps.core.previewLabel(s.id)),
        review: (s) => reviewUrl(deps, s),
        claim: (code) => `${deps.dashOrigin ?? deps.origin}/claim?c=${encodeURIComponent(code)}`,
        // Form posts go to the main origin (pages/f/[site]/[form].ts), whatever domain serves the site.
        form: (s, form) => `${deps.origin}/f/${s.slug}/${encodeURIComponent(form)}`,
      },
      issueToken: access
        ? undefined
        : (site) => deps.core.issueSiteToken(site.id, 'anonymous publish'),
    };
    return callTool(ctx, name, args);
  }
}
