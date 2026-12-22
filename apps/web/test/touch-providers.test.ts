import { describe, expect, it } from 'vitest';
import { touchModels } from '../src/lib/touch/providers';

const prompt = { system: 's', user: 'u' };

describe('Touch providers', () => {
  it('offers nothing without bindings or keys, free models first otherwise', () => {
    expect(touchModels({})).toEqual([]);
    const ids = touchModels({
      AI: { run: async () => ({ response: '{}' }) },
      GROQ_API_KEY: 'k',
      ANTHROPIC_API_KEY: 'k',
    }).map((m) => m.id);
    expect(ids).toEqual([
      '@cf/google/gemma-4-26b-a4b-it',
      'groq/openai/gpt-oss-120b',
      'claude-haiku-5-5',
    ]);
    // Without an Anthropic key the last resort is on Cloudflare too.
    const noKey = touchModels({ AI: { run: async () => ({}) } }).map((m) => m.id);
    expect(noKey.at(-1)).toBe('@cf/zai-org/glm-5.3-flash');
  });

  it('reads both Workers AI answer shapes and fails on Groq quota', async () => {
    const [a] = touchModels({
      AI: { run: async () => ({ choices: [{ message: { content: 'x' } }] }) },
    });
    const [b] = touchModels({ AI: { run: async () => ({ response: { rules: [] } }) } });
    expect(await a!.complete(prompt)).toBe('x');
    expect(await b!.complete(prompt)).toBe('{"rules":[]}');
    const quota = (async () => new Response('slow down', { status: 429 })) as typeof fetch;
    const [g] = touchModels({ GROQ_API_KEY: 'k' }, quota);
    await expect(g!.complete(prompt)).rejects.toThrow('429');
  });
});
