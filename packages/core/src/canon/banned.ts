import type { Core } from '../core';
import { bannedPhrase, jsonWords } from './checks';

/** Why settings that visitors will read break one of the owner's rules, or null. */
export async function bannedPhraseIn(
  core: Pick<Core, 'getCanon'>,
  siteId: string,
  config: unknown,
): Promise<string | null> {
  const rules = (await core.getCanon(siteId))?.doc.rules ?? [];
  const hit = bannedPhrase(rules, jsonWords(config));
  return hit && `The owner's rule forbids "${hit.phrase}": ${hit.rule.words}. Nothing was saved.`;
}
