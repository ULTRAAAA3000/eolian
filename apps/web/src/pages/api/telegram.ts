import type { APIRoute } from 'astro';
import { getExtensionRuntime } from '../../lib/cms/runtime';
import { connectorConfig } from '../../lib/connectors/config';
import { handleUpdate } from '../../lib/connectors/link';

export const prerender = false;

/** Telegram's webhook for Eolian's bot. */
export const POST: APIRoute = async ({ request }) => {
  const rt = await getExtensionRuntime();
  const bot = connectorConfig().telegram;
  if (!rt?.vault || !bot) return new Response('Not found', { status: 404 });
  return handleUpdate(request, { core: rt.core, vault: rt.vault, bot });
};
