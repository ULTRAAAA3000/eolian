import { callTool, toolList, type Core, type Site, type ToolContext } from '@eolian/core';
import type { McpExtension } from '../doctor/mcp';
import { consume, type RateLimitPolicy } from '../doctor/rate-limit';
import type { KeyValueStore } from '../doctor/store';

/**
 * Mounts the core's agent tools on the MCP endpoint and adds authentication.
 *
 * Access model (stage 2.1): a site token (`eol_...`). `site_create` mints one for an anonymous
 * site; every other tool needs it, as `Authorization: Bearer <token>` or as the `site_token`
 * argument (chat connectors cannot change headers mid-conversation). Accounts and OAuth come
 * in stage 2.3 (docs/core-architecture.md, section 7).
 */

export const CREATE_POLICY: RateLimitPolicy = {
  scope: 'site-create',
  limit: 5,
  windowSeconds: 3600,
};

const TOKEN_PROP = {
  type: 'string',
  description: 'Access token returned by site_create (starts with "eol_"). Required.',
};

const bearer = (request: Request) =>
  /^Bearer\s+(\S+)$/i.exec(request.headers.get('authorization') ?? '')?.[1];

export interface CmsMcpDeps {
  core: Core;
  /** Public origin of the site, e.g. https://eolian.app */
  origin: string;
  /** Origin of the account area; claim links point there. Default: origin. */
  dashOrigin?: string;
  /** When set, published sites live at https://<slug>.<sitesDomain>/ (served by apps/serve). */
  sitesDomain?: string;
  store: KeyValueStore;
  createPolicy?: RateLimitPolicy;
}

export function createCmsExtension(deps: CmsMcpDeps): McpExtension {
  const policy = deps.createPolicy ?? CREATE_POLICY;
  const siteUrl = (s: Site) =>
    deps.sitesDomain ? `https://${s.slug}.${deps.sitesDomain}/` : `${deps.origin}/s/${s.slug}/`;

  const tools = toolList().map((t) => {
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

  return {
    tools,
    instructions:
      'Eolian CMS: create a site with site_create (returns an access token), write files with draft_write, run draft_check, then publish. Pass the token as site_token in every later call. Signed-in users can connect to /mcp/account instead and use their account.',
    async call(name, rawArgs, request, client) {
      const result = await handle(name, rawArgs, request, client);
      // Usage counter for the owner admin panel; must never affect the call itself.
      await deps.core.admin
        .recordMcpCall(name, !(result as { isError?: boolean }).isError)
        .catch(() => undefined);
      return result;
    },
  };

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
              text: 'Missing "site_token". Call site_create first and pass the token it returns, or connect through /mcp/account to use your account.',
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
              text: 'The access token is invalid, revoked or the site has expired.',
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

    if (access && name === 'site_create' && access.siteId) {
      return {
        content: [
          {
            type: 'text',
            text: 'This connection is limited to one site, so it cannot create new ones.',
          },
        ],
        isError: true,
      };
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
      urls: {
        live: siteUrl,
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
