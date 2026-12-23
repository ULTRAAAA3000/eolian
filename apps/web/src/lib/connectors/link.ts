/**
 * Tying a Telegram chat to an account: the dashboard makes a one-time code, the person presses
 * Start on the bot with it, and Telegram tells us which chat that was.
 */
import type { Core } from '@eolian/core';
import { installBuiltin } from '../extensions/builtin';
import type { Vault } from '../extensions/vault';
import type { ConnectorConfig } from './config';
import { botCall, sendText, sha256Hex, webhookSecret } from './telegram';

const CODE_TTL_MS = 30 * 60_000;
type Bot = NonNullable<ConnectorConfig['telegram']>;

export async function startLink(
  core: Core,
  accountId: string,
  bot: Bot,
  origin: string,
  fetcher?: typeof fetch,
): Promise<string> {
  // Told to Telegram here, so there is no setup step to forget; saying it again changes nothing.
  await botCall(
    bot.token,
    'setWebhook',
    {
      url: `${origin}/api/telegram`,
      secret_token: await webhookSecret(bot.token),
      allowed_updates: ['message'],
    },
    fetcher,
  );
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  const code = Array.from(bytes, (x) => x.toString(16).padStart(2, '0')).join('');
  await core.connectors.putLinkCode(accountId, await sha256Hex(code), CODE_TTL_MS);
  return `https://t.me/${bot.bot}?start=${code}`;
}

export interface WebhookDeps {
  core: Core;
  vault: Vault;
  bot: Bot;
  fetch?: typeof fetch;
}

interface Update {
  message?: { text?: string; chat?: { id?: number; type?: string } };
}

/** What the bot is sent. Only Telegram knows the header's value. */
export async function handleUpdate(request: Request, d: WebhookDeps): Promise<Response> {
  const header = request.headers.get('x-telegram-bot-api-secret-token');
  if (request.method !== 'POST' || header !== (await webhookSecret(d.bot.token)))
    return new Response('Forbidden', { status: 403 });
  if (Number(request.headers.get('content-length') ?? 0) > 100_000)
    return new Response('Too large', { status: 413 });
  const update = (await request.json().catch(() => null)) as Update | null;
  const chat = update?.message?.chat;
  const text = update?.message?.text ?? '';
  // Private chats only: in a group, others would read visitors' details.
  const code = /^\/start ([0-9a-f]{48})$/.exec(text)?.[1];
  // Always 200 from here on: anything else makes Telegram send the update again.
  if (chat?.type !== 'private' || typeof chat.id !== 'number') return new Response('ok');
  const reply = (words: string) =>
    sendText(d.bot.token, String(chat.id), words, d.fetch).catch(() => undefined);
  const accountId = code && (await d.core.connectors.takeLinkCode(await sha256Hex(code)));
  if (!accountId) {
    await reply(
      'To get alerts here, open Telegram alerts in your Eolian dashboard and press Link.',
    );
    return new Response('ok');
  }
  await installBuiltin(d.core, accountId, 'telegram');
  await d.core.setExtensionConnection(accountId, 'telegram', {
    sealed: await d.vault.seal(accountId, 'telegram', String(chat.id)),
    meta: { linked: true },
  });
  await reply('Linked. New bookings, requests and messages from your sites will show up here.');
  return new Response('ok');
}
