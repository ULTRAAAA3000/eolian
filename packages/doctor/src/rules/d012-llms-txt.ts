import type { Rule } from '../types';
import { makeFix } from './helpers';

export const d012: Rule = {
  id: 'D-012',
  title: 'Guide for AI (llms.txt)',
  weight: 2,
  evaluate(obs) {
    const llms = obs.ai.llms;
    if (!llms) return { status: 'skipped', message: 'llms.txt could not be checked on this site.' };
    if (llms.found) return { status: 'passed', message: 'The site has an llms.txt file.' };
    return {
      status: 'warning',
      message:
        'There is no /llms.txt, a short index that helps AI assistants find the right pages. It is a young convention and optional.',
      fix: makeFix(obs, `${obs.domain} has no /llms.txt.`, [
        'Add a plain text file at /llms.txt: "# Site name", then "> one sentence about it", then "## Pages" with a Markdown list of links and a few words on each.',
        'Sites published with Eolian get this file automatically.',
      ]),
    };
  },
};
