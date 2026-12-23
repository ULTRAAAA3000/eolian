import { connectorConfig } from '../../connectors/config';
import { GOOGLE_SCOPES, GoogleError, tokenRequest } from '../../connectors/google';
import { ExtensionError, type ExtensionDef } from '../types';

/**
 * Two extensions over one Google sign-in client. Each asks only for what it does and keeps its
 * own token, so a person can have the calendar without the spreadsheet and the other way round.
 */
const IDS = ['google-calendar', 'google-sheets'] as const;

function googleExtension(
  id: (typeof IDS)[number],
  scopes: string[],
  card: Pick<
    ExtensionDef,
    'name' | 'accent' | 'tagline' | 'description' | 'features' | 'worksWith'
  >,
): ExtensionDef {
  return {
    ...card,
    id,
    category: 'Connector',
    area: 'connectors',
    provider: { name: 'Google', url: 'https://www.google.com' },
    get status() {
      return connectorConfig().google ? ('available' as const) : ('soon' as const);
    },
    noPaste: true,
    home: `/dashboard/connectors/${id}`,
    connect: {
      authorizeUrl({ state, redirectUri }) {
        const q = new URLSearchParams({
          client_id: connectorConfig().google?.clientId ?? '',
          redirect_uri: redirectUri,
          response_type: 'code',
          scope: scopes.join(' '),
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
        if (!t.refresh_token || !scopes.every((s) => granted.has(s)))
          throw new ExtensionError('Allow every permission asked for to connect.');
        return { secret: t.refresh_token };
      },
      verify() {
        return Promise.reject(new ExtensionError('Press Connect and allow access at Google.'));
      },
      secretLabel: 'Key',
    },
    async onDisconnect({ secret, accountId, core, fetch }) {
      await core.connectors.disconnect(accountId, [
        id === 'google-calendar' ? 'calendar' : 'sheets',
      ]);
      // Revoking one token withdraws everything the person allowed this app, so it is done
      // only when the other Google extension is not using it.
      const others = await core.listExtensionConnections(accountId);
      if (
        others.some(
          (c) => c.extensionId !== id && (IDS as readonly string[]).includes(c.extensionId),
        )
      )
        return;
      await fetch('https://oauth2.googleapis.com/revoke', {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ token: secret }).toString(),
      });
    },
  };
}

export const googleCalendar = googleExtension('google-calendar', GOOGLE_SCOPES.calendar, {
  name: 'Google Calendar',
  accent: '#1a73e8',
  tagline: 'Busy times close booking, and bookings show up in your calendar.',
  description:
    'Busy time in your Google Calendar is closed for booking, and confirmed bookings appear in a calendar named Eolian. Eolian sees only when you are busy, never what your events say.',
  features: ['Busy times close slots', 'Bookings in your calendar'],
  worksWith: ['Booking'],
});

export const googleSheets = googleExtension('google-sheets', GOOGLE_SCOPES.sheets, {
  name: 'Google Sheets',
  accent: '#188038',
  tagline: 'Every booking, price request and message as a row.',
  description:
    'Bookings, price requests, accepted quotes and form messages are logged in a spreadsheet in your Google Drive. Eolian sees only the files it made.',
  features: ['Bookings and quotes', 'Form messages'],
  worksWith: ['Booking', 'Quotes', 'Messages'],
});
