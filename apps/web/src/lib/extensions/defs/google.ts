import { connectorConfig } from '../../connectors/config';
import { GOOGLE_SCOPES, GoogleError, tokenRequest } from '../../connectors/google';
import { ExtensionError, type ExtensionDef } from '../types';

export const google: ExtensionDef = {
  id: 'google',
  name: 'Google Calendar & Sheets',
  category: 'Connector',
  accent: '#1a73e8',
  tagline: 'Your calendar closes busy times, bookings and messages land where you work.',
  description:
    'Busy time in your Google Calendar is closed for booking. Confirmed bookings appear in a calendar named Eolian. Bookings, price requests and messages can also be logged in a spreadsheet. Eolian sees only when you are busy, never what your events say, and only files it made itself.',
  features: ['Busy times close slots', 'Bookings in your calendar', 'Log in a spreadsheet'],
  provider: { name: 'Google', url: 'https://www.google.com' },
  get status() {
    return connectorConfig().google ? ('available' as const) : ('soon' as const);
  },
  noPaste: true,
  home: '/dashboard/extensions/google/sites',
  connect: {
    authorizeUrl({ state, redirectUri }) {
      const q = new URLSearchParams({
        client_id: connectorConfig().google?.clientId ?? '',
        redirect_uri: redirectUri,
        response_type: 'code',
        scope: GOOGLE_SCOPES.join(' '),
        // A refresh token is given only with a fresh consent.
        access_type: 'offline',
        prompt: 'consent',
        state,
      });
      return `https://accounts.google.com/o/oauth2/v2/auth?${q}`;
    },
    async exchange({ code, redirectUri, fetch }) {
      const client = connectorConfig().google;
      if (!client) throw new ExtensionError('Google connectors are not set up on this server.');
      let t: Awaited<ReturnType<typeof tokenRequest>>;
      try {
        t = await tokenRequest(
          client,
          { grant_type: 'authorization_code', code, redirect_uri: redirectUri },
          fetch,
        );
      } catch (e) {
        if (e instanceof GoogleError) throw new ExtensionError('Google refused the connection.');
        throw e;
      }
      // Google lets the person untick single permissions.
      const granted = new Set((t.scope ?? '').split(' '));
      if (!t.refresh_token || !GOOGLE_SCOPES.every((s) => granted.has(s)))
        throw new ExtensionError('Allow all three permissions to connect.');
      return { secret: t.refresh_token };
    },
    verify() {
      return Promise.reject(new ExtensionError('Press Install and allow access at Google.'));
    },
    secretLabel: 'Key',
  },
  async onDisconnect({ secret, accountId, core, fetch }) {
    await core.connectors.disconnect(accountId, ['calendar', 'sheets']);
    await fetch('https://oauth2.googleapis.com/revoke', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ token: secret }).toString(),
    });
  },
};
