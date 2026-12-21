import type { Rule } from '../types';
import { makeFix } from './helpers';

export const d015: Rule = {
  id: 'D-015',
  title: 'Markdown for AI agents',
  weight: 1,
  evaluate(obs) {
    const md = obs.ai.markdown;
    if (!md)
      return { status: 'skipped', message: 'The home page could not be asked for Markdown.' };
    if (md.served) return { status: 'passed', message: 'Agents that ask for Markdown receive it.' };
    return {
      status: 'warning',
      message:
        'The site answers only with HTML. Serving Markdown to agents that ask for it makes pages much cheaper to read. This is optional.',
      fix: makeFix(obs, `${obs.domain} does not serve Markdown to "Accept: text/markdown".`, [
        'On Cloudflare, turn on "Markdown for Agents" for the zone. Elsewhere, return a Markdown version of the page when the Accept header asks for text/markdown, with "Vary: Accept".',
        'Sites published with Eolian do this automatically.',
      ]),
    };
  },
};
