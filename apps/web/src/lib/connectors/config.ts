/**
 * Whether this server can offer the connectors. Set by the runtime from its variables; the
 * extension cards say "Coming soon" until then.
 */
import type { GoogleClient } from './google';

export interface ConnectorConfig {
  /** Only with GOOGLE_CONNECTORS=on: sign-in alone does not enable the Calendar API. */
  google?: GoogleClient;
  telegram?: { token: string; bot: string };
}

export interface ConnectorEnv {
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  GOOGLE_CONNECTORS?: string;
  TELEGRAM_BOT_TOKEN?: string;
  TELEGRAM_BOT_NAME?: string;
}

export function readConnectorConfig(e: ConnectorEnv): ConnectorConfig {
  const bot = e.TELEGRAM_BOT_NAME?.trim().replace(/^@/, '');
  return {
    google:
      e.GOOGLE_CONNECTORS === 'on' && e.GOOGLE_CLIENT_ID && e.GOOGLE_CLIENT_SECRET
        ? { clientId: e.GOOGLE_CLIENT_ID, clientSecret: e.GOOGLE_CLIENT_SECRET }
        : undefined,
    telegram:
      e.TELEGRAM_BOT_TOKEN && bot && /^\w{5,32}$/.test(bot)
        ? { token: e.TELEGRAM_BOT_TOKEN, bot }
        : undefined,
  };
}

let current: ConnectorConfig = {};
export const setConnectorConfig = (c: ConnectorConfig) => {
  current = c;
};
export const connectorConfig = () => current;
