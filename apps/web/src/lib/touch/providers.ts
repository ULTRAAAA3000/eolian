/**
 * Models behind "ask for this", in the order they are tried: the two free ones first, then a
 * cheap paid key. Every one is optional; without its binding or key it is left out.
 *
 *  1. Cloudflare Workers AI: free daily allowance, billed by Cloudflare above it (Workers Paid).
 *  2. Groq free tier: no card, small daily quota.
 *  3. Claude Haiku: paid, the fallback when the free ones are out or cannot do it. Without an
 *     Anthropic key, GLM Flash on Workers AI takes its place (paid through Cloudflare).
 *
 * The person's own agent over MCP is the other free route and needs nothing here.
 */
import Anthropic from '@anthropic-ai/sdk';
import type { Model } from '@eolian/core';

export interface TouchEnv {
  AI?: { run(model: string, input: Record<string, unknown>): Promise<unknown> };
  /** Overrides the Workers AI model, e.g. to compare models without a release. */
  TOUCH_WORKERS_MODEL?: string;
  GROQ_API_KEY?: string;
  ANTHROPIC_API_KEY?: string;
}

const WORKERS_MODEL = '@cf/google/gemma-4-26b-a4b-it';
const GROQ_MODEL = 'openai/gpt-oss-120b';
const HAIKU_MODEL = 'claude-haiku-5-5';
const GLM_MODEL = '@cf/zai-org/glm-5.3-flash';
const TIMEOUT_MS = 20_000;
/** Room for the answer and for models that think first. */
const MAX_TOKENS = 4000;

/** Workers AI answers as `{ response }` or in the chat-completions shape, by model. */
function answerText(out: unknown): string {
  const o = out as { response?: unknown; choices?: { message?: { content?: unknown } }[] };
  const text = o?.choices?.[0]?.message?.content ?? o?.response;
  if (typeof text === 'string') return text;
  if (text && typeof text === 'object') return JSON.stringify(text);
  throw new Error('Empty answer');
}

function withTimeout<T>(work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('Model timed out')), TIMEOUT_MS);
  });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

export function touchModels(env: TouchEnv, fetcher: typeof fetch = fetch): Model[] {
  const models: Model[] = [];
  const chat = (system: string, user: string) => [
    { role: 'system', content: system },
    { role: 'user', content: user },
  ];

  const ai = env.AI;
  const workers = (id: string): Model => ({
    id,
    complete: async ({ system, user }) =>
      answerText(
        await withTimeout(ai!.run(id, { messages: chat(system, user), max_tokens: MAX_TOKENS })),
      ),
  });
  if (ai) models.push(workers(env.TOUCH_WORKERS_MODEL || WORKERS_MODEL));

  if (env.GROQ_API_KEY) {
    const key = env.GROQ_API_KEY;
    models.push({
      id: `groq/${GROQ_MODEL}`,
      complete: async ({ system, user }) => {
        const res = await fetcher('https://api.groq.com/openai/v1/chat/completions', {
          method: 'POST',
          headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
          body: JSON.stringify({
            model: GROQ_MODEL,
            messages: chat(system, user),
            max_completion_tokens: MAX_TOKENS,
          }),
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
        if (!res.ok) throw new Error(`Groq answered ${res.status}`);
        return answerText(await res.json());
      },
    });
  }

  if (env.ANTHROPIC_API_KEY) {
    const client = new Anthropic({
      apiKey: env.ANTHROPIC_API_KEY,
      timeout: TIMEOUT_MS,
      maxRetries: 1,
      fetch: fetcher,
    });
    models.push({
      id: HAIKU_MODEL,
      complete: async ({ system, user }) => {
        const message = await client.messages.create({
          model: HAIKU_MODEL,
          max_tokens: MAX_TOKENS,
          output_config: { effort: 'low' },
          system,
          messages: [{ role: 'user', content: user }],
        });
        if (message.stop_reason === 'refusal') throw new Error('Refused');
        return message.content.map((b) => (b.type === 'text' ? b.text : '')).join('');
      },
    });
  } else if (ai) {
    models.push(workers(GLM_MODEL));
  }

  return models;
}
