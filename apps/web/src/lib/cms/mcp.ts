import { claimCodeFrom } from '../auth/next';
import { notSignedIn } from './handoff';
import {
  CoreError,
  callTool,
  needsApproval,
  toolList,
  type Builds,
  type Core,
  type Site,
  type ToolContext,
} from '@eolian/core';
import type { Mailer } from '../waitlist/mailer';
import { compare, type BrowserBinding } from './screenshot';
import {
  APP_MIME_TYPE,
  CARD_TOOLS,
  PREVIEW_APP_HTML,
  PREVIEW_APP_URI,
  VIEW_KEY,
  type DraftView,
} from './preview-app';
import { factsUrl, liveUrl, previewUrl, reviewUrl } from './urls';
import { sendApprovalMail } from './notify';
import type { McpExtension } from '../doctor/mcp';
import { consume, type RateLimitPolicy } from '../doctor/rate-limit';
import type { KeyValueStore } from '../doctor/store';
import { importProblem, importWebsite, problemText } from '../import/service';
import { curlCommand, githubWorkflow } from '../import/snippets';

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

const IMPORT_SITE = {
  name: 'import_site',
  title: 'Publish an existing website',
  description:
    'Publish a website that already exists, from a public GitHub or GitLab repository: plain HTML, or a project with its built output (dist, build, out) committed. Without "site" a new site is created; with it that site\'s files are replaced. On a site with an owner the result waits for their approval (review link). Eolian does not run builds: a source project is answered with the steps. For a folder on your own computer, call upload_key and run the command it returns.',
  inputSchema: {
    type: 'object',
    properties: {
      git_url: { type: 'string', description: 'Like https://github.com/name/site' },
      site: { type: 'string', description: 'Id or slug of a site to replace.' },
      name: { type: 'string', description: 'Name of the new site.' },
      folder: { type: 'string', description: 'Folder of the repository to publish.' },
      strip_external_scripts: {
        type: 'boolean',
        description: 'Remove script tags from other hosts; features they provide stop working.',
      },
    },
    required: ['git_url'],
    additionalProperties: false,
  },
  annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: true },
};

const UPLOAD_KEY = {
  name: 'upload_key',
  title: 'Upload a folder from your computer',
  description:
    'For agents that can run commands (Claude Code, Cursor): returns a command that zips a built website folder and publishes it into the site. The key in it works for one hour.',
  inputSchema: {
    type: 'object',
    properties: { site: { type: 'string', description: 'Site id or slug.' } },
    additionalProperties: false,
  },
  annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
};

const BUILD_STATUS = {
  name: 'build_status',
  title: 'Cloud build status',
  description:
    'How the latest cloud build of a site went. import_site starts one for a source project of a site that has an owner.',
  inputSchema: {
    type: 'object',
    properties: { site: { type: 'string', description: 'Site id or slug.' } },
    additionalProperties: false,
  },
  annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
};

const UPLOAD_KEY_TTL_MS = 60 * 60 * 1000;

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
  /** Cloud build queue; without it unbuilt projects are only explained. */
  builds?: Builds;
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
  /** Used to download repositories; tests replace it. */
  fetchImpl?: typeof fetch;
}

export function createCmsExtension(deps: CmsMcpDeps): McpExtension {
  const policy = deps.createPolicy ?? CREATE_POLICY;
  const siteUrl = (s: Site) => liveUrl(deps, s);
  const claimUrl = (code: string) =>
    `${deps.dashOrigin ?? deps.origin}/claim?c=${encodeURIComponent(code)}`;

  const notifyApproval = (site: Site, message: string) => sendApprovalMail(deps, site, message);

  async function screenshot(
    site: Site,
    urls: { before: string | null; after: string },
    device: 'phone' | 'desktop',
  ) {
    const rate = await consume(deps.store, site.id, SCREENSHOT_POLICY);
    if (!rate.allowed) return { error: 'No screenshot: too many in the last hour.' };
    return compare(deps.browser!, urls, device);
  }

  const anonymousTools = [...toolList(), IMPORT_SITE, UPLOAD_KEY, BUILD_STATUS].map((t) => {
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
    ? [
        ...toolList().filter((t) => t.name !== 'site_claim_link'),
        SITE_ADD,
        IMPORT_SITE,
        UPLOAD_KEY,
        BUILD_STATUS,
      ]
    : anonymousTools;

  // Both keys: the current one and the one older clients of MCP Apps still read.
  const cardMeta = {
    ui: { resourceUri: PREVIEW_APP_URI },
    'ui/resourceUri': PREVIEW_APP_URI,
  };

  return {
    tools: tools.map((t) => (CARD_TOOLS.has(t.name) ? { ...t, _meta: cardMeta } : t)),
    resources: [
      {
        uri: PREVIEW_APP_URI,
        name: 'Draft card',
        mimeType: APP_MIME_TYPE,
        text: PREVIEW_APP_HTML,
        // Nothing is loaded from outside, so no `csp` domains are declared.
        _meta: { ui: { prefersBorder: true } },
      },
    ],
    ...(deps.accountMode ? { serverInfo: { name: 'eolian', title: 'Eolian' } } : {}),
    instructions: deps.accountMode
      ? 'Eolian CMS, signed in: site_create makes a site in the user\'s account; it appears in their dashboard at once. Write files with draft_write, run draft_check, show the draft with draft_preview, then publish. publish normally answers "awaiting_approval": give the user the review link, and report the site as updated only when publish_status says it was published. With several sites pass "site" (id or slug). A site published earlier without an account is added with site_add. An existing website is published with import_site (from GitHub/GitLab) or upload_key (from a folder).'
      : 'Eolian CMS: create a site with site_create (returns an access token), write files with draft_write, run draft_check, then publish. Pass the token as site_token in every later call. Show the draft with draft_preview before publishing. If publish answers "awaiting_approval" (the site has an owner), give the user the review link and wait for publish_status. After publishing always give the user both the live address and the claim link from the result: opening the claim link puts the site in their dashboard, otherwise it is deleted after 48 hours. This connection is not signed in: it cannot edit sites that are already in someone\'s account. For those, tell the person to replace this connector with /mcp/account. An existing website is published with import_site (from GitHub/GitLab) or upload_key (from a folder).',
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
    } else if (name !== 'site_create' && !(name === IMPORT_SITE.name && !token && !args.site)) {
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
      // site_create, or import_site making a new site.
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

    const creates = name === IMPORT_SITE.name && !rawArgs.site;
    if (
      access &&
      (name === 'site_create' || name === 'site_connect' || name === SITE_ADD.name || creates)
    ) {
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
        facts: (s) => factsUrl(deps, s),
        claim: claimUrl,
        // Form posts go to the main origin (pages/f/[site]/[form].ts), whatever domain serves the site.
        form: (s, form) => `${deps.origin}/f/${s.slug}/${encodeURIComponent(form)}`,
        quote: (s) => {
          const base = `${deps.dashOrigin ?? deps.origin}/dashboard/extensions/quote/${s.id}`;
          return {
            page: `${deps.origin}/quote/${s.slug}`,
            inbox: base,
            settings: `${base}/settings`,
          };
        },
        connectors: () => {
          const base = `${deps.dashOrigin ?? deps.origin}/dashboard/connectors`;
          return {
            calendar: `${base}/google-calendar`,
            sheets: `${base}/google-sheets`,
            telegram: `${base}/telegram`,
          };
        },
        circle: (s) => `${deps.dashOrigin ?? deps.origin}/dashboard/extensions/circle/${s.id}`,
        booking: (s) => ({
          page: `${deps.origin}/book/${s.slug}`,
          settings: `${deps.dashOrigin ?? deps.origin}/dashboard/extensions/slot/${s.id}`,
        }),
      },
      issueToken: access
        ? undefined
        : (site) => deps.core.issueSiteToken(site.id, 'anonymous publish'),
    };
    if (name === IMPORT_SITE.name) return importTool(ctx, args, access?.accountId, authed);
    if (name === BUILD_STATUS.name) {
      const site = await ctx.resolveSite(typeof args.site === 'string' ? args.site : undefined);
      if ('error' in site) return fail(site.error);
      const job = await deps.builds?.latestForSite(site.id);
      if (!job) return fail('This site has had no cloud build.');
      const message = {
        queued: 'Waiting to be built. Ask again in a minute.',
        running: 'Building. Ask again in a minute.',
        done: `Built and published as version ${job.version}.\nLive: ${siteUrl(site)}`,
        awaiting_approval: `Built, NOT PUBLISHED YET: the owner has to approve.\nGive the user this review link:\n${reviewUrl(deps, site)}`,
        failed: `The build failed. ${job.error ?? ''}\n\n${job.log.slice(-3000)}`,
      }[job.status];
      return {
        content: [{ type: 'text', text: message }],
        structuredContent: { message, status: job.status, build: job.id },
      };
    }
    if (name === UPLOAD_KEY.name) {
      const site = await ctx.resolveSite(typeof args.site === 'string' ? args.site : undefined);
      if ('error' in site) return fail(site.error);
      const key = await deps.core.issueSiteToken(site.id, 'upload key', UPLOAD_KEY_TTL_MS);
      const command = curlCommand(deps.origin, key);
      const message = `Build the site, then run this from the project folder (change "dist" to the folder that has index.html). It replaces the files of "${site.name}". The key works for one hour.\n\n${command}`;
      return {
        content: [{ type: 'text', text: message }],
        structuredContent: { message, command },
      };
    }
    const result = await callTool(ctx, name, args);
    if (!CARD_TOOLS.has(name) || result.isError) return result;
    // The card is an extra: whatever goes wrong while filling it, the answer itself stands.
    const view = await cardView(ctx, args, result).catch(() => null);
    return view ? { ...result, _meta: { [VIEW_KEY]: view } } : result;
  }

  /** What the chat card shows next to the answer of draft_preview or publish. */
  async function cardView(
    ctx: ToolContext,
    args: Record<string, unknown>,
    result: Awaited<ReturnType<typeof callTool>>,
  ): Promise<DraftView | null> {
    const site = await ctx.resolveSite(typeof args.site === 'string' ? args.site : undefined);
    if ('error' in site) return null;
    const data = (result as { structuredContent?: Record<string, unknown> }).structuredContent;
    if (data?.commit) {
      return { state: 'published', site: site.name, changes: [], more: 0, liveUrl: siteUrl(site) };
    }
    const draft = await deps.core.draftStatus(site.id);
    if (!draft.exists) return { state: 'none', site: site.name, changes: [], more: 0 };
    const preview = await ctx.urls.preview?.(site);
    const page = typeof args.page === 'string' ? args.page.replace(/^\/+/, '') : '';
    return {
      state: data?.status === 'awaiting_approval' ? 'waiting' : 'draft',
      site: site.name,
      changes: draft.changes.slice(0, 8).map(({ path, change }) => ({ path, change })),
      more: Math.max(0, draft.changes.length - 8),
      ...(preview
        ? { previewUrl: preview + page.split('/').map(encodeURIComponent).join('/') }
        : {}),
      // Only an owned site has a review page to sign in to.
      ...(needsApproval(site) ? { reviewUrl: reviewUrl(deps, site) } : {}),
    };
  }

  async function importTool(
    ctx: ToolContext,
    args: Record<string, unknown>,
    accountId: string | undefined,
    authed: Site | null,
  ) {
    const str = (v: unknown) => (typeof v === 'string' && v ? v : undefined);
    let site = authed ?? undefined;
    if (accountId ? str(args.site) : authed) {
      const found = await ctx.resolveSite(str(args.site));
      if ('error' in found) return fail(found.error);
      site = found;
    }
    try {
      const r = await importWebsite({
        core: deps.core,
        source: { gitUrl: str(args.git_url) ?? '' },
        site,
        accountId,
        name: str(args.name),
        subdir: str(args.folder),
        stripExternalScripts: args.strip_external_scripts === true,
        author: 'agent',
        fetchImpl: deps.fetchImpl,
        builds: deps.builds,
      });
      if (r.build) {
        const message = `This project has to be built first, so Eolian is building it in the cloud. It takes a few minutes: call build_status for "${r.site.slug}".`;
        return {
          content: [{ type: 'text', text: message }],
          structuredContent: {
            message,
            status: 'building',
            site: { id: r.site.id, slug: r.site.slug },
          },
        };
      }
      const url = siteUrl(r.site);
      const fresh = r.created && !accountId;
      const siteToken = fresh ? await deps.core.issueSiteToken(r.site.id, 'import') : undefined;
      if (r.version === null) {
        if (r.notify) await ctx.notifyApproval?.(r.site, r.message);
        const review = reviewUrl(deps, r.site);
        const waiting = `NOT PUBLISHED YET: the owner has to approve.\nGive the user this review link:\n${review}\nThen use publish_status to learn the answer.`;
        return {
          content: [{ type: 'text', text: waiting }],
          structuredContent: {
            message: waiting,
            status: 'awaiting_approval',
            reviewUrl: review,
            site: { id: r.site.id, slug: r.site.slug },
          },
        };
      }
      const claim =
        r.site.status === 'anonymous'
          ? claimUrl(await deps.core.createClaimCode(r.site.id))
          : undefined;
      const message = [
        `Published version ${r.version} with ${r.files} files.\nLive: ${url}`,
        ...r.notes,
        ...(claim
          ? [
              `This site has no owner yet and is deleted after 48 hours. Give the owner this link to keep it:\n${claim}`,
            ]
          : []),
        ...(siteToken
          ? [`Access token (pass as "site_token" for later changes): ${siteToken}`]
          : []),
      ].join('\n\n');
      return {
        content: [{ type: 'text', text: message }],
        structuredContent: {
          message,
          url,
          site: { id: r.site.id, slug: r.site.slug },
          ...(claim ? { claimUrl: claim } : {}),
          ...(siteToken ? { siteToken } : {}),
          warnings: r.warnings,
        },
      };
    } catch (e) {
      const p = importProblem(e);
      const message = p.build
        ? `${problemText(p)}\n\nIf you can run commands: build it and upload the result (upload_key, or POST ${deps.origin}/api/deploy). Otherwise the owner can add this GitHub Actions workflow as .github/workflows/eolian.yml, with a site key from their dashboard saved as the secret EOLIAN_TOKEN:\n\n${githubWorkflow(deps.origin, p.build)}`
        : problemText(p);
      return {
        content: [{ type: 'text', text: message }],
        structuredContent: { message },
        isError: true,
      };
    }
  }
}
