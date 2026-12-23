import { buildReport } from './engine';
import { observe, type ObserveOptions } from './observe';
import type { Report } from './types';

export { observe, type ObserveOptions } from './observe';
export { DnsClient } from './observe/dns';
export { observeRdap } from './observe/rdap';
export { buildReport, runRules, computeScore } from './engine';
export { defaultRules } from './rules';
export { normalizeDomain, InvalidDomainError } from './domain';
export { isPublicIp, safeFetch, assertSafeUrl, BlockedTargetError, DnsFailure } from './ssrf';
export type { Resolver } from './ssrf';
export * from './types';

/** One call: observe the domain and produce the report. */
export async function diagnose(domain: string, options?: ObserveOptions): Promise<Report> {
  return buildReport(await observe(domain, options));
}
