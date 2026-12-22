import { readBytes } from '../body';
import { clientKey } from './rate-limit';
import { CORS_HEADERS, json } from './http';
import { agentPrompt, diffReports, fixPlan, summarize } from './format';
import { runDoctor, type DoctorDeps, type DoctorOutcome } from './service';

/**
 * Minimal MCP server over Streamable HTTP, stateless, JSON responses only.
 *
 * Deliberately hand-rolled: three read-only tools need no sessions or SSE, and it keeps
 * the Worker bundle small. Spec: https://modelcontextprotocol.io/specification
 */

const SUPPORTED_VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05'];
const SERVER_INFO = { name: 'eolian-site-doctor', title: 'Eolian Site Doctor', version: '0.1.0' };

const domainSchema = {
  type: 'object',
  properties: {
    domain: {
      type: 'string',
      description: 'Domain or URL to diagnose, e.g. "example.com" or "https://example.com/".',
    },
  },
  required: ['domain'],
  additionalProperties: false,
};

const TOOLS = [
  {
    name: 'doctor_check',
    title: 'Check a domain',
    description:
      'Diagnose why a website or domain is not working or not reachable: registration status, nameservers, DNS records, redirects, HTTPS, email DNS, indexing, and whether AI assistants can read the site (robots.txt, llms.txt, structured data, Markdown). Returns a 0-100 score and per-check results. Read-only, no account needed.',
    inputSchema: domainSchema,
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: true },
  },
  {
    name: 'doctor_fix_plan',
    title: 'Get a fix plan',
    description:
      'Get an ordered, step-by-step plan to fix every failed or warning check for a domain (registrar and DNS steps), plus a ready-to-use prompt. Uses a recent report when available.',
    inputSchema: domainSchema,
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: true },
  },
  {
    name: 'doctor_recheck',
    title: 'Re-check a domain',
    description:
      'Run a fresh scan after changes were made and report what was fixed or got worse compared with the previous check. Call it after applying a fix plan.',
    inputSchema: domainSchema,
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: true },
  },
] as const;

export interface McpResource {
  uri: string;
  name: string;
  mimeType: string;
  text: string;
  _meta?: Record<string, unknown>;
}

/** Extra tools mounted next to Doctor on the same endpoint (one connector for Claude Free). */
export interface McpExtension {
  tools: readonly Record<string, unknown>[];
  instructions?: string;
  /** Server name shown by the client; default: Site Doctor. */
  serverInfo?: { name: string; title: string };
  /** Static pages a client may read, e.g. the UI shown with a tool's result (MCP Apps). */
  resources?: readonly McpResource[];
  call(
    name: string,
    args: Record<string, unknown>,
    request: Request,
    client: string,
  ): Promise<unknown>;
}

/** Fits one 5 MB file (the per-file limit) as base64; more files go in several calls. */
const MAX_BODY = 8_000_000;

interface RpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
}

const ok = (id: RpcRequest['id'], result: unknown) => ({ jsonrpc: '2.0', id: id ?? null, result });
const err = (id: RpcRequest['id'], code: number, message: string) => ({
  jsonrpc: '2.0',
  id: id ?? null,
  error: { code, message },
});

function toolError(text: string) {
  return { content: [{ type: 'text', text }], isError: true };
}

function outcomeError(outcome: Extract<DoctorOutcome, { ok: false }>) {
  return toolError(outcome.message);
}

async function callTool(
  name: string,
  args: Record<string, unknown> | undefined,
  client: string,
  deps: DoctorDeps,
) {
  const domain = args?.domain;
  if (typeof domain !== 'string') return toolError('"domain" is required and must be a string.');

  if (name === 'doctor_check') {
    const o = await runDoctor(domain, client, deps);
    if (!o.ok) return outcomeError(o);
    return {
      content: [{ type: 'text', text: summarize(o.report) }],
      structuredContent: { report: o.report, cached: o.cached },
    };
  }
  if (name === 'doctor_fix_plan') {
    const o = await runDoctor(domain, client, deps);
    if (!o.ok) return outcomeError(o);
    return {
      content: [{ type: 'text', text: fixPlan(o.report) }],
      structuredContent: {
        domain: o.report.domain,
        score: o.report.score,
        prompt: agentPrompt(o.report),
      },
    };
  }
  if (name === 'doctor_recheck') {
    const o = await runDoctor(domain, client, deps, { fresh: true });
    if (!o.ok) return outcomeError(o);
    const diff =
      o.previous && o.report.grade !== 'unknown' ? diffReports(o.previous, o.report) : null;
    const head = o.cached
      ? ''
      : diff
        ? `Compared with the previous check: score ${diff.scoreBefore} -> ${diff.scoreAfter}. Fixed: ${diff.fixed.join(', ') || 'none'}. Newly broken: ${diff.regressed.join(', ') || 'none'}.\n\n`
        : 'No earlier check found for comparison.\n\n';
    const note = o.cached
      ? 'Note: a scan ran moments ago, so this is that result (re-checks are throttled per domain).\n\n'
      : '';
    return {
      content: [{ type: 'text', text: note + head + summarize(o.report) }],
      structuredContent: { report: o.report, comparison: diff, cached: o.cached },
    };
  }
  return null;
}

async function handleMessage(
  msg: RpcRequest,
  client: string,
  deps: DoctorDeps,
  request: Request,
  ext?: McpExtension,
) {
  if (msg?.jsonrpc !== '2.0' || typeof msg.method !== 'string') {
    return err(msg?.id, -32600, 'Invalid Request');
  }
  const isNotification = msg.id === undefined;
  switch (msg.method) {
    case 'initialize': {
      const wanted = String(msg.params?.protocolVersion ?? '');
      const protocolVersion = SUPPORTED_VERSIONS.includes(wanted) ? wanted : SUPPORTED_VERSIONS[0];
      return ok(msg.id, {
        protocolVersion,
        capabilities: {
          tools: { listChanged: false },
          ...(ext?.resources?.length ? { resources: {} } : {}),
        },
        serverInfo: { ...SERVER_INFO, ...ext?.serverInfo },
        instructions:
          'Eolian Site Doctor diagnoses domain and website problems. Start with doctor_check, apply the steps from doctor_fix_plan, then confirm with doctor_recheck.' +
          (ext?.instructions ? ` ${ext.instructions}` : ''),
      });
    }
    case 'ping':
      return ok(msg.id, {});
    case 'tools/list':
      return ok(msg.id, { tools: [...TOOLS, ...(ext?.tools ?? [])] });
    case 'resources/list':
      return ok(msg.id, {
        resources: (ext?.resources ?? []).map(({ uri, name, mimeType }) => ({
          uri,
          name,
          mimeType,
        })),
      });
    case 'resources/templates/list':
      return ok(msg.id, { resourceTemplates: [] });
    case 'resources/read': {
      const hit = ext?.resources?.find((r) => r.uri === msg.params?.uri);
      if (!hit) return err(msg.id, -32002, 'Resource not found');
      const { uri, mimeType, text, _meta } = hit;
      return ok(msg.id, { contents: [{ uri, mimeType, text, ...(_meta ? { _meta } : {}) }] });
    }
    case 'tools/call': {
      const name = String(msg.params?.name ?? '');
      const own = ext?.tools.some((t) => t.name === name);
      if (own) {
        const args = (msg.params?.arguments ?? {}) as Record<string, unknown>;
        return ok(msg.id, await ext!.call(name, args, request, client));
      }
      if (!TOOLS.some((t) => t.name === name)) return err(msg.id, -32602, `Unknown tool: ${name}`);
      const result = await callTool(
        name,
        msg.params?.arguments as Record<string, unknown> | undefined,
        client,
        deps,
      );
      return ok(msg.id, result);
    }
    default:
      if (isNotification) return null; // e.g. notifications/initialized
      return err(msg.id, -32601, `Method not found: ${msg.method}`);
  }
}

export async function handleMcpRequest(
  request: Request,
  deps: DoctorDeps,
  ext?: McpExtension,
  /** Who to count rate limits against. Default: the caller's address. */
  caller?: string,
): Promise<Response> {
  if (request.method === 'OPTIONS')
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  if (request.method !== 'POST') {
    // No server-initiated stream and no sessions to terminate.
    return new Response('Method Not Allowed', {
      status: 405,
      headers: { allow: 'POST, OPTIONS', ...CORS_HEADERS },
    });
  }

  const length = Number(request.headers.get('content-length') ?? 0);
  if (length > MAX_BODY) return json(err(null, -32600, 'Request too large'), 413);

  let payload: unknown;
  try {
    const bytes = await readBytes(request, MAX_BODY);
    if (!bytes) return json(err(null, -32600, 'Request too large'), 413);
    payload = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return json(err(null, -32700, 'Parse error'), 400);
  }

  const client = caller ?? clientKey(request);
  const batch = Array.isArray(payload);
  const messages = (batch ? payload : [payload]) as RpcRequest[];
  if (messages.length === 0 || messages.length > 10) {
    return json(err(null, -32600, 'Invalid batch size'), 400);
  }

  // One at a time: the rate limiter reads, then writes its counter, so messages run side by side
  // would all see the same count and a batch of 10 would get 10 times the allowance (audit F-04).
  const responses = [];
  for (const m of messages) {
    const r = await handleMessage(m, client, deps, request, ext);
    if (r !== null) responses.push(r);
  }
  if (responses.length === 0) return new Response(null, { status: 202, headers: CORS_HEADERS });
  return json(batch ? responses : responses[0]);
}
