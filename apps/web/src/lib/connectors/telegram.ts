/** Eolian's Telegram bot. Used by both Workers, hence no web-only imports. */
export class TelegramError extends Error {
  constructor(readonly status: number) {
    super(`Telegram answered ${status}`);
  }
}

export async function botCall(
  token: string,
  method: string,
  body: Record<string, unknown>,
  fetcher: typeof fetch = fetch,
): Promise<unknown> {
  const res = await fetcher(`https://api.telegram.org/bot${token}/${method}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(8_000),
  });
  if (!res.ok) throw new TelegramError(res.status);
  return ((await res.json()) as { result?: unknown }).result;
}

/** Plain text: nothing a visitor typed can turn into formatting or a hidden link. */
export const sendText = (token: string, chat: string, text: string, fetcher?: typeof fetch) =>
  botCall(
    token,
    'sendMessage',
    { chat_id: chat, text: text.slice(0, 3500), link_preview_options: { is_disabled: true } },
    fetcher,
  );

export async function sha256Hex(value: string): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return Array.from(new Uint8Array(d), (x) => x.toString(16).padStart(2, '0')).join('');
}

/** What Telegram must send back with every update; follows from the bot token. */
export const webhookSecret = (token: string) => sha256Hex(`eolian-telegram-webhook:${token}`);
