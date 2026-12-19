# Site Doctor: web page, HTTP API and MCP server

All three surfaces share one service layer (`apps/web/src/lib/doctor/service.ts`), so
validation, caching and rate limiting behave identically.

| Surface | URL                             |
| ------- | ------------------------------- |
| Page    | `/doctor` (supports `?domain=`) |
| API     | `POST /api/doctor`              |
| MCP     | `POST /mcp` (Streamable HTTP)   |

## HTTP API

```sh
curl -X POST https://eolian.app/api/doctor \
  -H 'content-type: application/json' \
  -d '{"domain":"example.com"}'
```

Body: `{ "domain": string, "fresh"?: boolean }`. `fresh: true` asks for a re-scan; it is
served from cache while the cached report is younger than 20 s.
Response: `{ report, previous, cached }`. `report` is the `@eolian/doctor` report without
the raw `observation`. Errors: `400 invalid_domain|invalid_json`, `413`, `429 rate_limited`
(with `Retry-After`), `502 scan_failed`. Rate-limit headers: `X-RateLimit-Limit/Remaining`.

## MCP server

Stateless, JSON responses, no account or key. Tools (all read-only):

- `doctor_check { domain }` score and per-check results
- `doctor_fix_plan { domain }` ordered fix steps plus a ready-to-paste agent prompt
- `doctor_recheck { domain }` fresh scan and what changed since the previous check

Add to **Claude Code**: `claude mcp add --transport http eolian-doctor https://eolian.app/mcp`

**Claude.ai / Desktop**: Settings, Connectors, Add custom connector, URL `https://eolian.app/mcp`.

**Cursor** (`~/.cursor/mcp.json`):

```json
{ "mcpServers": { "eolian-doctor": { "url": "https://eolian.app/mcp" } } }
```

## Caching and rate limiting

- Reports are cached for 10 minutes per normalised domain; cache hits are free and do not
  count against rate limits. The raw observation is never stored or returned.
- Only fresh scans are limited: 12 per 10 minutes per client (IPv6 grouped by /64).
- No registrant data is collected by the engine, so none is stored.

### Bindings and variables (all optional)

| Name                         | Type         | Purpose                                                     |
| ---------------------------- | ------------ | ----------------------------------------------------------- |
| `DOCTOR_KV`                  | KV namespace | Shared cache and counters across all isolates and locations |
| `DOCTOR_CACHE_TTL_SECONDS`   | text/json    | Report cache lifetime (default 600)                         |
| `DOCTOR_SCAN_LIMIT`          | text/json    | Fresh scans per client per window (default 12)              |
| `DOCTOR_SCAN_WINDOW_SECONDS` | text/json    | Window length (default 600)                                 |

Without `DOCTOR_KV` the service falls back to per-isolate memory: it works, but cache and
limits are then not shared between isolates. Create the namespace and add it in
`apps/web/cloudflare.config.ts` (`bindings.kv()` under the worker's `bindings`, key
`DOCTOR_KV`), or bind it in the Cloudflare dashboard.

KV counters are not atomic, so limits are approximate. For hard guarantees add a
Cloudflare WAF rate-limiting rule on `/api/doctor` and `/mcp` as the outer layer.

## Known gaps

- Workers cannot read TLS certificates, so certificate expiry is not checked until a
  `certProvider` is wired in.
