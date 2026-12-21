import type { Rule } from '../types';
import { makeFix } from './helpers';

export const d013: Rule = {
  id: 'D-013',
  title: 'Title, description and structured data',
  weight: 4,
  evaluate(obs) {
    const home = obs.ai.home;
    if (!home)
      return { status: 'skipped', message: 'The home page could not be read for this check.' };
    const missing: string[] = [];
    if (!home.title) missing.push('a <title>');
    if (!home.description) missing.push('a meta description');
    if (!home.jsonLdTypes.length && !home.truncated) {
      missing.push(home.jsonLdInvalid ? 'valid structured data (JSON-LD)' : 'structured data');
    }
    if (!missing.length)
      return {
        status: 'passed',
        message: home.jsonLdTypes.length
          ? `The home page describes itself (${home.jsonLdTypes.slice(0, 4).join(', ')}).`
          : 'The home page has a title and a description.',
      };
    return {
      status: 'warning',
      message: `The home page is missing ${missing.join(', ')}, so search engines and AI have to guess what the site is.`,
      evidence: { missing, jsonLdInvalid: home.jsonLdInvalid },
      fix: makeFix(obs, `The home page of ${obs.domain} is missing ${missing.join(', ')}.`, [
        'Add a specific <title> and <meta name="description"> to the page head.',
        'Add a <script type="application/ld+json"> block with schema.org data: Organization or LocalBusiness with name, url, and only real contact details.',
        'Check it with https://validator.schema.org.',
      ]),
    };
  },
};
