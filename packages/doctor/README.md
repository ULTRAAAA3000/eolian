# @eolian/doctor

Site Doctor diagnostic engine. Pure TypeScript, no Node-only APIs: runs on Cloudflare Workers (uses `fetch`, `AbortSignal`, `TextDecoder`, DNS-over-HTTPS).

```ts
import { diagnose } from '@eolian/doctor';

const report = await diagnose('example.com');
// { score, grade, summary, findings: [{ ruleId, status, message, fix: { steps, agentPrompt } }], observation }
```

## Layers

1. **Observation** (`src/observe`): RDAP (status, expiry, nameservers, registrar name only), DoH (A/AAAA/CNAME/CAA/MX/TXT/NS, `_dmarc`, common DKIM selectors), HTTP(S) probes of apex and www with the full redirect chain, robots header/meta. Network failures are recorded, never thrown.
2. **Rules** (`src/rules`): pure functions `Observation -> RuleResult`, registered in `rules/index.ts`. Provider and nameserver signatures are data tables (`providers.ts`, `d002`).
3. **Engine** (`src/engine.ts`): runs rules (a throwing rule becomes `skipped`), weighted score 0-100 (skipped rules excluded, warning = half credit), and a cap of 40 when a critical rule fails.

| Rule  | Checks                                                                                      |
| ----- | ------------------------------------------------------------------------------------------- |
| D-001 | Registry status: clientHold/serverHold, pendingDelete, expiry                               |
| D-002 | Nameservers, `emailverification.info` suspension marker, parking, mismatch                  |
| D-003 | A/AAAA/CNAME presence, dangling CNAME, private IPs                                          |
| D-004 | CNAME on apex                                                                               |
| D-005 | CAA blocking issuance (incl. provider CA)                                                   |
| D-006 | www/apex redirects, loops, permanence                                                       |
| D-007 | HTTPS errors, Cloudflare 525/526, HTTP->HTTPS, cert expiry (if a cert provider is injected) |
| D-008 | MX, SPF (duplicates, lookup limit), DMARC, DKIM hints                                       |
| D-009 | noindex in `X-Robots-Tag` / `<meta name="robots">`                                          |
| D-010 | Vercel / Netlify specific setup errors                                                      |
| D-016 | HSTS and `X-Content-Type-Options` on the home page (warns only when both are missing)       |

## Security and privacy

- All HTTP goes through `safeFetch` (`src/ssrf.ts`): http/https and ports 80/443 only, every hop's hostname must resolve to public IPs (IPv4 and IPv6, incl. mapped/NAT64/6to4), manual redirects with hop limit and loop detection, timeout, streamed response-size cap.
- DNS rebinding between our DoH check and the platform's own resolution cannot be fully excluded from userland; Workers' network isolation is the second layer.
- RDAP `entities` (registrant contacts) are never read or stored. Only the registrar organisation name is kept.

## Known limits

- Workers cannot read peer certificates. Certificate expiry needs an injected `certProvider`; without it D-007 relies on handshake success/failure.
- Input should be a registrable domain; no public-suffix list is bundled.
- `robots.txt` is not checked yet.

## Develop

```
npm install
npm test
npm run typecheck
```
