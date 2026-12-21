import type { Rule } from '../types';
import { makeFix } from './helpers';

/** Less than this and a script-driven page is effectively blank to a crawler. */
const MIN_TEXT = 200;

export const d014: Rule = {
  id: 'D-014',
  title: 'Text is readable without JavaScript',
  weight: 4,
  evaluate(obs) {
    const home = obs.ai.home;
    if (!home)
      return { status: 'skipped', message: 'The home page could not be read for this check.' };
    if (home.textLength >= MIN_TEXT || home.scripts === 0 || home.truncated) {
      return { status: 'passed', message: 'The page text is in the HTML itself.' };
    }
    return {
      status: 'warning',
      message: `The home page has only ${home.textLength} characters of text until scripts run. Most AI crawlers do not run scripts, so they see an almost empty page.`,
      evidence: { textLength: home.textLength, scripts: home.scripts },
      fix: makeFix(obs, `The home page of ${obs.domain} is rendered by JavaScript only.`, [
        'Render the main text into the HTML: use static generation or server rendering (for Vite/React apps add a prerender step, or use Astro/Next static export).',
        'Verify with "View source": the headline and main text must be visible there.',
      ]),
    };
  },
};
