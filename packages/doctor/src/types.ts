/**
 * Public types for the Site Doctor engine.
 *
 * Two layers:
 *  - Observation: raw, normalised facts gathered from the network. Contains no
 *    personal data (RDAP entities/registrant contacts are never retained).
 *  - Report: the result of running rules over an Observation.
 */

export type RecordType = 'A' | 'AAAA' | 'CNAME' | 'CAA' | 'MX' | 'TXT' | 'NS';

/** Result of one DNS query. `ok=false` means the lookup itself failed (not NXDOMAIN/NODATA). */
export interface DnsAnswerSet {
  ok: boolean;
  /** DNS RCODE (0 = NOERROR, 3 = NXDOMAIN, 2 = SERVFAIL ...). */
  rcode: number;
  /** Normalised answer data. TXT strings are joined; names have no trailing dot, lowercased. */
  answers: string[];
  error?: string;
}

export type DnsRecords = Record<RecordType, DnsAnswerSet>;

export interface DnsObservation {
  apex: DnsRecords;
  www: DnsRecords;
  /** TXT at _dmarc.<domain>. */
  dmarc: DnsAnswerSet;
  /** DKIM selectors that returned a record, e.g. "google", "selector1". */
  dkimSelectors: string[];
  /** Selectors we probed (so rules can say "none of N common selectors"). */
  dkimProbed: string[];
}

export interface RdapObservation {
  /** ok: parsed; not_found: registry says no such domain; unavailable: no RDAP server / error. */
  state: 'ok' | 'not_found' | 'unavailable';
  /** EPP status codes, normalised to lowerCamel (e.g. "clientHold"). */
  statuses: string[];
  registeredAt?: string;
  expiresAt?: string;
  updatedAt?: string;
  /** Registry-level nameservers, lowercased, no trailing dot. */
  nameservers: string[];
  /** Registrar organisation name only (a company, not a person). */
  registrar?: string;
  error?: string;
}

export interface HttpHop {
  url: string;
  status: number;
  /** Resolved absolute Location, when the hop is a redirect. */
  location?: string;
}

export interface HttpFinal {
  url: string;
  status: number;
  /** Lowercased header names. Only a safe allow-list is kept. */
  headers: Record<string, string>;
  /** X-Robots-Tag directive value, if any. */
  robotsHeader?: string;
  /** Content of <meta name="robots|googlebot"> (merged), if any. */
  robotsMeta?: string;
  /** Up to ~2 KB of the body start, for provider error signatures. */
  bodySnippet?: string;
}

export interface HttpProbe {
  /** URL we started from. */
  start: string;
  chain: HttpHop[];
  final?: HttpFinal;
  /** Set when the probe could not complete. */
  error?: {
    kind:
      | 'dns'
      | 'tls'
      | 'timeout'
      | 'connect'
      | 'blocked'
      | 'too_many_redirects'
      | 'redirect_loop'
      | 'other';
    message: string;
  };
}

export interface HttpObservation {
  /** http://<apex> */
  apexHttp: HttpProbe;
  /** https://<apex> */
  apexHttps: HttpProbe;
  /** http://www.<apex> */
  wwwHttp: HttpProbe;
  /** https://www.<apex> */
  wwwHttps: HttpProbe;
}

export interface TlsObservation {
  /** Optional certificate info, supplied by an injected provider (Workers cannot read certs). */
  apex?: CertInfo;
  www?: CertInfo;
}

export interface CertInfo {
  notAfter: string;
  issuer?: string;
}

export interface Observation {
  domain: string;
  observedAt: string;
  rdap: RdapObservation;
  dns: DnsObservation;
  http: HttpObservation;
  tls: TlsObservation;
  ai: AiObservation;
}

/** What AI assistants and their crawlers get from the home page's origin. */
export interface AiObservation {
  /** Final origin of the home page, when one answered successfully. */
  origin?: string;
  /** Absent: not fetched. `found: false`: the server answered that there is no such file. */
  robots?: { found: boolean; text: string };
  llms?: { found: boolean };
  markdown?: { served: boolean };
  home?: {
    title: string;
    description: string;
    /** Types named in the page's JSON-LD blocks. */
    jsonLdTypes: string[];
    jsonLdInvalid: number;
    /** Characters of text present in the HTML itself, without running scripts. */
    textLength: number;
    scripts: number;
    /** The page was larger than the download limit, so counts are a lower bound. */
    truncated: boolean;
  };
}

// ---------------------------------------------------------------------------
// Rules and report
// ---------------------------------------------------------------------------

export type FindingStatus = 'passed' | 'warning' | 'failed' | 'skipped';

export interface Fix {
  /** Human-readable steps, in order. */
  steps: string[];
  /** A ready-to-paste prompt for an AI coding/ops agent. */
  agentPrompt: string;
}

export interface Finding {
  ruleId: string;
  title: string;
  status: FindingStatus;
  message: string;
  /** Machine-readable facts that led to the verdict (safe to show). */
  evidence?: Record<string, unknown>;
  /** Present for warning/failed. */
  fix?: Fix;
}

export interface RuleResult {
  status: FindingStatus;
  message: string;
  evidence?: Record<string, unknown>;
  fix?: Fix;
}

export interface Rule {
  id: string;
  title: string;
  /** Relative weight in the score. */
  weight: number;
  /** A failed critical rule caps the overall score (the site is effectively down). */
  critical?: boolean;
  evaluate(obs: Observation): RuleResult;
}

export interface Report {
  schemaVersion: 1;
  domain: string;
  generatedAt: string;
  /** 0-100. */
  score: number;
  /** `unknown`: the scan could not gather enough data; `score` is meaningless (0). */
  grade: 'healthy' | 'needs_attention' | 'broken' | 'unknown';
  /** Set with grade `unknown`: why nothing could be concluded. */
  notice?: string;
  summary: Record<FindingStatus, number>;
  findings: Finding[];
  observation: Observation;
}
