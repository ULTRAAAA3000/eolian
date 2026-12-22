/**
 * The two server actions of Design mode. Styles and moves go to the draft of one page, guarded
 * by the file hash like the text editor's saves, and never to visitors.
 */
import {
  applyStyles,
  askModels,
  cleanRules,
  CoreError,
  markRegions,
  MAX_RULES_PER_SAVE,
  swapElements,
  type Core,
  type Model,
} from '@eolian/core';

/** Small counter store (Workers KV). Counting is approximate, which is enough for a cap. */
export interface Counter {
  get(key: string): Promise<string | null>;
  put(key: string, value: string, options: { expirationTtl: number }): Promise<void>;
}

/** Requests to our models per day: per account, and for everyone together (protects the bill). */
export const ASKS_PER_ACCOUNT = 30;
export const ASKS_PER_DAY = 300;

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
  });

const fail = (e: unknown) => {
  if (!(e instanceof CoreError)) throw e;
  return json(e.code === 'conflict' ? 409 : 400, { ok: false, error: e.message });
};

function parse(raw: unknown): unknown {
  try {
    return typeof raw === 'string' && raw.length <= 100_000 ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export async function touchSave(core: Core, siteId: string, form: FormData): Promise<Response> {
  try {
    const path = String(form.get('path') ?? '');
    const file = (await core.listFiles(siteId, 'draft')).find((f) => f.path === path);
    if (!file || !/\.html?$/i.test(path) || file.hash !== form.get('hash')) {
      throw new CoreError(
        'conflict',
        'This page was changed elsewhere (by your agent, or in another tab). Reload and try again.',
      );
    }
    const before = new TextDecoder().decode((await core.readFile(siteId, path, 'draft'))!);
    const target = form.get('move');
    let after: string;
    let answer: Record<string, unknown>;
    if (typeof target === 'string') {
      // Styles get lasting names first: a selector by position would now mean another block.
      const named = applyStyles(before, []);
      const other = String(form.get('with') ?? '');
      const moved = swapElements(named.html, target, other);
      after = moved.html;
      // The open page keeps its editable pieces, so it is told their new numbers.
      const marked = swapElements(markRegions(named.html), target, other).html;
      const regions = [...marked.matchAll(/ data-eol="(\d+)"/g)].map((m) => Number(m[1]));
      answer = { anchors: named.anchors, order: moved.order, regions };
    } else {
      const { rules } = cleanRules(parse(form.get('rules')), MAX_RULES_PER_SAVE);
      if (rules.length === 0) throw new CoreError('invalid', 'Nothing to change.');
      const styled = applyStyles(before, rules);
      after = styled.html;
      answer = { anchors: styled.anchors };
    }
    await core.writeDraft(siteId, [{ path, content: new TextEncoder().encode(after) }]);
    const saved = (await core.listFiles(siteId, 'draft')).find((f) => f.path === path)!;
    return json(200, { ok: true, hash: saved.hash, ...answer });
  } catch (e) {
    return fail(e);
  }
}

async function take(counter: Counter, accountId: string, day: string): Promise<boolean> {
  const keys = [
    [`touch:${day}:${accountId}`, ASKS_PER_ACCOUNT],
    [`touch:${day}:all`, ASKS_PER_DAY],
  ] as const;
  const used = await Promise.all(keys.map(async ([k]) => Number(await counter.get(k)) || 0));
  if (keys.some(([, max], i) => used[i]! >= max)) return false;
  // KV refuses a second write to one key within a second. A miscount is better than no answer.
  await Promise.allSettled(
    keys.map(([k], i) => counter.put(k, String(used[i]! + 1), { expirationTtl: 172_800 })),
  );
  return true;
}

/** Answers with rules to preview; the page then saves them like any other change. */
export async function touchAsk(
  models: Model[],
  counter: Counter | undefined,
  accountId: string,
  form: FormData,
  now = new Date(),
): Promise<Response> {
  const wish = String(form.get('wish') ?? '').trim();
  const context = parse(form.get('context')) as {
    target?: unknown;
    elements?: unknown;
    viewport?: unknown;
  } | null;
  if (!wish || typeof context?.target !== 'string' || !Array.isArray(context.elements)) {
    return json(400, { ok: false, error: 'Select something and say what you want.' });
  }
  if (models.length === 0 || !counter) {
    return json(200, {
      ok: false,
      error: 'Instant requests are not switched on yet. Ask your agent instead.',
    });
  }
  if (!(await take(counter, accountId, now.toISOString().slice(0, 10)))) {
    return json(200, {
      ok: false,
      error: 'The free requests for today are used up. Ask your agent, or come back tomorrow.',
    });
  }
  const result = await askModels(models, {
    wish,
    target: context.target,
    elements: context.elements.filter(
      (e): e is { target: string; tag: string; styles: Record<string, string> } =>
        typeof e?.target === 'string',
    ),
    viewport: Number(context.viewport) || 1280,
  });
  if (!result.ok && result.failures.length) console.warn('touch-ask', result.failures.join(' | '));
  return result.ok
    ? json(200, { ok: true, rules: result.rules, summary: result.summary })
    : json(200, { ok: false, error: result.message });
}
