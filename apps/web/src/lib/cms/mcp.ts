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
      'Eolian CMS: create a site with site_create (returns an access token), write files with draft_write, run draft_check, then publish. Pass the token as site_token in every later call.',
    async call(name, rawArgs, request, client) {
      const { site_token, ...args } = rawArgs;
      const token = typeof site_token === 'string' ? site_token : bearer(request);

      let authed: Site | null = null;
      if (name !== 'site_create') {
        if (!token) {
          return {
            content: [
              {
                type: 'text',
                text: 'Missing "site_token". Call site_create first and pass the token it returns.',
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

      const ctx: ToolContext = {
        core: deps.core,
        async resolveSite(ref) {
          if (authed && (!ref || ref === authed.id || ref === authed.slug)) return authed;
          return { error: 'This token does not give access to that site.' };
        },
        urls: {
          live: siteUrl,
          claim: (code) => `${deps.origin}/claim?c=${encodeURIComponent(code)}`,
        },
        issueToken: (site) => deps.core.issueSiteToken(site.id, 'anonymous publish'),
      };
      return callTool(ctx, name, args);
    },
  };
}
