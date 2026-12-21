import { allowsHome } from '../robots';
import type { Rule } from '../types';
import { makeFix } from './helpers';

/** Crawlers behind AI answers. Training crawlers are the owner's choice and are not judged. */
const ANSWER_AGENTS = [
  'OAI-SearchBot',
  'ChatGPT-User',
  'Claude-SearchBot',
  'Claude-User',
  'PerplexityBot',
];

export const d011: Rule = {
  id: 'D-011',
  title: 'AI assistants can read the site (robots.txt)',
  weight: 6,
  evaluate(obs) {
    const robots = obs.ai.robots;
    if (!robots)
      return { status: 'skipped', message: 'robots.txt could not be checked on this site.' };
    if (!robots.found)
      return { status: 'passed', message: 'No robots.txt, so AI assistants are not blocked.' };
    const blocked = ANSWER_AGENTS.filter((a) => !allowsHome(robots.text, a));
    if (!blocked.length)
      return { status: 'passed', message: 'robots.txt lets AI search and assistants in.' };
    return {
      status: 'warning',
      message: `robots.txt keeps out ${blocked.join(', ')}. Those assistants cannot quote or link to this site.`,
      evidence: { blocked },
      fix: makeFix(
        obs,
        `robots.txt of ${obs.domain} blocks AI assistants: ${blocked.join(', ')}.`,
        [
          `Decide whether you want to appear in AI answers. If you do, remove the Disallow rules for ${blocked.join(', ')} (or add "Allow: /" groups for them).`,
          'You can still block model training separately (GPTBot, ClaudeBot, Google-Extended, CCBot).',
          'If a CDN or firewall has an "block AI bots" switch, check it too: it works even without robots.txt.',
        ],
      ),
    };
  },
};
