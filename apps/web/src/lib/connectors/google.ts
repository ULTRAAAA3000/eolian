/**
 * The few Google calls the connectors make, with the narrowest scopes that do the job: busy
 * times only (not what the events are), calendars Eolian itself created, and files Eolian itself
 * created. Used by both Workers, hence no web-only imports.
 */
export const GOOGLE_SCOPES = {
  calendar: [
    'https://www.googleapis.com/auth/calendar.freebusy',
    'https://www.googleapis.com/auth/calendar.app.created',
  ],
  sheets: ['https://www.googleapis.com/auth/drive.file'],
};

export interface GoogleClient {
  clientId: string;
  clientSecret: string;
}

export class GoogleError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
  ) {
    super(`Google answered ${status} ${code}`);
  }
}

const CAL = 'https://www.googleapis.com/calendar/v3';
const SHEETS = 'https://sheets.googleapis.com/v4/spreadsheets';
const TIMEOUT_MS = 8_000;

async function read(res: Response): Promise<Record<string, unknown>> {
  const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (res.ok) return body;
  const e = body.error as string | { status?: string } | undefined;
  throw new GoogleError(res.status, typeof e === 'string' ? e : (e?.status ?? ''));
}

export async function tokenRequest(
  client: GoogleClient,
  params: Record<string, string>,
  fetcher: typeof fetch = fetch,
) {
  const res = await fetcher('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      ...params,
      client_id: client.clientId,
      client_secret: client.clientSecret,
    }).toString(),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  return (await read(res)) as { access_token?: string; refresh_token?: string; scope?: string };
}

/** Calls made for one account, with its short-lived access token. */
export function googleApi(access: string, fetcher: typeof fetch = fetch) {
  async function call(method: string, url: string, body?: unknown) {
    const res = await fetcher(url, {
      method,
      headers: {
        authorization: `Bearer ${access}`,
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (res.status === 204) return {};
    return read(res);
  }
  const calendarUrl = (id: string) => `${CAL}/calendars/${encodeURIComponent(id)}/events`;
  return {
    async busy(from: number, to: number): Promise<{ start: number; end: number }[]> {
      const r = (await call('POST', `${CAL}/freeBusy`, {
        timeMin: new Date(from).toISOString(),
        timeMax: new Date(to).toISOString(),
        items: [{ id: 'primary' }],
      })) as {
        calendars?: { primary?: { busy?: { start: string; end: string }[]; errors?: unknown } };
      };
      const primary = r.calendars?.primary;
      // An error here must not read as "free all the time".
      if (!primary || primary.errors) throw new GoogleError(502, 'freebusy');
      return (primary.busy ?? []).map((b) => ({
        start: Date.parse(b.start),
        end: Date.parse(b.end),
      }));
    },
    async createCalendar(summary: string): Promise<string> {
      return String((await call('POST', `${CAL}/calendars`, { summary })).id);
    },
    /** Creates the event or brings the one with this id up to date. */
    async putEvent(calendar: string, id: string, event: Record<string, unknown>) {
      const body = { ...event, id, status: 'confirmed' };
      try {
        await call('POST', calendarUrl(calendar), body);
      } catch (e) {
        if (!(e instanceof GoogleError) || e.status !== 409) throw e;
        await call('PUT', `${calendarUrl(calendar)}/${id}`, body);
      }
    },
    async deleteEvent(calendar: string, id: string) {
      try {
        await call('DELETE', `${calendarUrl(calendar)}/${id}`);
      } catch (e) {
        if (!(e instanceof GoogleError) || (e.status !== 404 && e.status !== 410)) throw e;
      }
    },
    async createSheet(title: string, header: string[]): Promise<string> {
      // The header goes in with the sheet: one call, so a failure leaves nothing half made.
      const values = header.map((v) => ({ userEnteredValue: { stringValue: v } }));
      const r = await call('POST', SHEETS, {
        properties: { title },
        sheets: [{ properties: { title: 'Eolian' }, data: [{ rowData: [{ values }] }] }],
      });
      return String(r.spreadsheetId);
    },
    /** RAW: what a visitor typed is kept as text, never run as a formula. */
    async appendRows(sheet: string, rows: string[][]) {
      await call(
        'POST',
        `${SHEETS}/${encodeURIComponent(sheet)}/values/A1:append?valueInputOption=RAW`,
        { values: rows },
      );
    },
  };
}
export type GoogleApi = ReturnType<typeof googleApi>;
