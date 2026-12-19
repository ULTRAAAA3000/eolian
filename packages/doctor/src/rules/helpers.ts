import type { Fix, Observation } from '../types';

/** Builds a Fix with a ready-to-paste agent prompt that embeds the context. */
export function makeFix(obs: Observation, problem: string, steps: string[]): Fix {
  const numbered = steps.map((s, i) => `${i + 1}. ${s}`).join('\n');
  const agentPrompt = [
    `You are helping fix a website/domain configuration problem for ${obs.domain}.`,
    '',
    `Problem: ${problem}`,
    '',
    'Do this:',
    numbered,
    '',
    'Rules: change only what is needed for this problem. Show me the exact records or settings you plan to change before applying them. After the change, verify it (DNS-over-HTTPS or dig for DNS, curl -I for HTTP) and report the result. DNS changes can take time to propagate.',
  ].join('\n');
  return { steps, agentPrompt };
}

export const dnsOk = (s: { ok: boolean }) => s.ok;

/** Does the apex resolve to at least one address (directly or through a CNAME)? */
export function addresses(obs: Observation, which: 'apex' | 'www'): string[] {
  const r = obs.dns[which];
  return [...r.A.answers, ...r.AAAA.answers];
}

export function hostOf(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return '';
  }
}
