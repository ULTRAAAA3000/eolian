import { ExtensionError } from '../types';

/** Vane's public REST API (https://vaneapp.dev/api/v1), called with the key made for Eolian. */
export const VANE_ORIGIN = 'https://vaneapp.dev';

export interface VaneChannel {
  id: string;
  platform: string;
  name: string;
  isActive: boolean;
}

export interface VanePost {
  id: string;
  groupId: string;
  channelId: string;
  channelName: string;
  platform: string;
  content: string;
  mediaUrl: string | null;
  /** Unix seconds. */
  scheduledAt: number;
  status: 'scheduled' | 'processing' | 'sent' | 'failed' | 'cancelled';
  error: string | null;
  sentAt: number | null;
  url: string | null;
}

export interface VaneMe {
  keyName: string;
  mode: 'live' | 'test';
  plan: string;
  apiAccess: boolean;
}

/** An error answer from Vane. `message` is Vane's own sentence and is safe to show. */
export class VaneApiError extends ExtensionError {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
  /** The key was revoked or is wrong: the person has to connect again. */
  get keyRejected(): boolean {
    return this.status === 401 || this.code === 'invalid_api_key';
  }
}

export class VaneClient {
  constructor(
    private readonly key: string,
    private readonly f: typeof fetch = fetch,
    private readonly origin: string = VANE_ORIGIN,
  ) {}

  private async call<T>(method: string, path: string, body?: unknown): Promise<T> {
    let res: Response;
    try {
      res = await this.f(`${this.origin}/api/v1${path}`, {
        method,
        headers: {
          authorization: `Bearer ${this.key}`,
          accept: 'application/json',
          'user-agent': 'Eolian/1.0 (+https://eolian.app)',
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(15_000),
      });
    } catch {
      throw new VaneApiError(0, 'unreachable', 'Vane did not answer. Try again in a moment.');
    }
    const data = (await res.json().catch(() => null)) as Record<string, unknown> | null;
    if (!res.ok || !data || data.ok === false) {
      const message =
        typeof data?.error === 'string' && data.error.length < 400
          ? data.error
          : `Vane answered with an error (${res.status}).`;
      throw new VaneApiError(res.status, typeof data?.code === 'string' ? data.code : '', message);
    }
    return data as T;
  }

  async me(): Promise<VaneMe> {
    const d = await this.call<{
      key: { name: string; mode: 'live' | 'test' };
      plan: string;
      apiAccess: boolean;
    }>('GET', '/me');
    return { keyName: d.key.name, mode: d.key.mode, plan: String(d.plan), apiAccess: d.apiAccess };
  }

  async channels(): Promise<VaneChannel[]> {
    return (await this.call<{ channels: VaneChannel[] }>('GET', '/channels')).channels;
  }

  async posts(view: 'upcoming' | 'history'): Promise<VanePost[]> {
    return (await this.call<{ posts: VanePost[] }>('GET', `/posts?view=${view}`)).posts;
  }

  async createPost(input: {
    content: string;
    channelIds: string[];
    /** Unix seconds. */
    scheduledAt: number;
    mediaUrl?: string;
  }): Promise<{ groupId: string; test: boolean }> {
    const d = await this.call<{ groupId: string; test?: boolean }>('POST', '/posts', {
      ...input,
      mediaUrl: input.mediaUrl || undefined,
    });
    return { groupId: d.groupId, test: d.test === true };
  }

  async cancelPost(id: string): Promise<void> {
    await this.call('DELETE', `/posts/${encodeURIComponent(id)}`);
  }
}
