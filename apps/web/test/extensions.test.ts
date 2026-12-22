import { describe, expect, it } from 'vitest';
import { MemoryBlobStore, applyMigrations, createCore } from '@eolian/core';
import { createVault } from '../src/lib/extensions/vault';
import {
  callbackUri,
  connectWithKey,
  finishConnect,
  getSecret,
  startConnect,
  type ExtensionDeps,
} from '../src/lib/extensions/flow';
import { ExtensionError, type ExtensionDef } from '../src/lib/extensions/types';
import { EXTENSIONS, extensionById } from '../src/lib/extensions/registry';
import { sqliteD1 } from './support';

const DASH = 'https://dash.eolian.test';
const SECRET = 'a-long-random-worker-secret-0123456789';

const def: ExtensionDef = {
  id: 'demo',
  name: 'Demo',
  tagline: 't',
  description: 'd',
  features: [],
  provider: { name: 'Demo', url: 'https://demo.test' },
  status: 'available',
  connect: {
    secretLabel: 'API key',
    authorizeUrl: ({ state, redirectUri }) =>
      `https://demo.test/connect?state=${state}&redirect_uri=${encodeURIComponent(redirectUri)}`,
    async exchange({ code }) {
      if (code !== 'good') throw new ExtensionError('bad code');
      return { secret: 'demo_key_123', meta: { label: 'Demo account' } };
    },
    async verify(secret) {
      if (!secret.startsWith('demo_')) throw new ExtensionError('Not a Demo key.');
      return { secret };
    },
  },
};

async function world() {
  const db = sqliteD1();
  await applyMigrations(db);
  const core = createCore({ db, blobs: new MemoryBlobStore() });
  const vault = (await createVault(SECRET))!;
  const d: ExtensionDeps = { core, vault, dash: DASH };
  const account = await core.upsertAccount({ googleSub: 'g1', email: 'a@x.com' });
  return { d, core, vault, account, db };
}

const post = () =>
  new Request(`${DASH}/dashboard/extensions/demo/connect`, {
    method: 'POST',
    headers: { origin: DASH },
  });

describe('vault', () => {
  it('is off without a long enough secret', async () => {
    expect(await createVault(undefined)).toBeNull();
    expect(await createVault('short')).toBeNull();
  });

  it('round-trips, never stores plain text, and is bound to account and extension', async () => {
    const v = (await createVault(SECRET))!;
    const sealed = await v.seal('acc1', 'vane', 'vane_secret');
    expect(sealed.startsWith('v1.')).toBe(true);
    expect(sealed).not.toContain('vane_secret');
    expect(await v.open('acc1', 'vane', sealed)).toBe('vane_secret');
    expect(await v.open('acc2', 'vane', sealed)).toBeNull();
    expect(await v.open('acc1', 'gladnod', sealed)).toBeNull();
    expect(await v.open('acc1', 'vane', sealed.slice(0, -3) + 'AAA')).toBeNull();
    const other = (await createVault('another-long-random-secret-9876543210'))!;
    expect(await other.open('acc1', 'vane', sealed)).toBeNull();
  });
});

describe('connect flow', () => {
  it('goes to the provider with a state cookie, and stores the key after the callback', async () => {
    const { d, account } = await world();
    const start = startConnect(post(), d, def);
    expect(start.status).toBe(303);
    const to = new URL(start.headers.get('location')!);
    expect(to.origin).toBe('https://demo.test');
    expect(to.searchParams.get('redirect_uri')).toBe(callbackUri(d, def));
    const cookie = start.headers.get('set-cookie')!;
    expect(cookie).toContain('HttpOnly');
    const state = to.searchParams.get('state')!;

    const back = new Request(`${callbackUri(d, def)}?state=${state}&code=good`, {
      headers: { cookie: cookie.split(';')[0]! },
    });
    const done = await finishConnect(back, d, def, account);
    expect(done.headers.get('location')).toBe('/dashboard/extensions/demo?connected=1');
    expect(await getSecret(d, account.id, 'demo')).toEqual({
      secret: 'demo_key_123',
      meta: { label: 'Demo account' },
    });
    // The database holds the sealed value only.
    const raw = await d.core.getExtensionConnection(account.id, 'demo');
    expect(raw!.sealed).not.toContain('demo_key_123');
  });

  it('refuses a callback with the wrong state, no cookie, a denied or a bad code', async () => {
    const { d, account } = await world();
    const cookie = startConnect(post(), d, def).headers.get('set-cookie')!.split(';')[0]!;
    const state = decodeURIComponent(cookie.split('=')[1]!).split('.')[1]!;
    const go = (qs: string, c?: string) =>
      finishConnect(
        new Request(`${callbackUri(d, def)}?${qs}`, { headers: c ? { cookie: c } : {} }),
        d,
        def,
        account,
      );
    expect((await go(`state=${state}&code=good`)).headers.get('location')).toContain('error=state');
    expect((await go(`state=nope&code=good`, cookie)).headers.get('location')).toContain(
      'error=state',
    );
    expect(
      (await go(`state=${state}&error=access_denied`, cookie)).headers.get('location'),
    ).toContain('error=denied');
    expect((await go(`state=${state}&code=wrong`, cookie)).headers.get('location')).toContain(
      'error=failed',
    );
    expect(await getSecret(d, account.id, 'demo')).toBeNull();
  });

  it('rejects a cross-site start and extensions that are not available', async () => {
    const { d } = await world();
    const evil = new Request(post(), { headers: { origin: 'https://evil.test' } });
    expect(startConnect(evil, d, def).status).toBe(403);
    const soon = startConnect(post(), d, { ...def, status: 'soon' });
    expect(soon.headers.get('location')).toBe('/dashboard/extensions/demo');
  });

  it('connects with a pasted key, validating it first', async () => {
    const { d, account } = await world();
    expect(await connectWithKey(d, def, account, 'wrong')).toBe('Not a Demo key.');
    expect(await connectWithKey(d, def, account, '  ')).toContain('Paste');
    expect(await connectWithKey(d, def, account, 'demo_abc')).toBeNull();
    expect((await getSecret(d, account.id, 'demo'))?.secret).toBe('demo_abc');
  });

  it('does not open a secret after the vault secret changes', async () => {
    const { d, account, core } = await world();
    await connectWithKey(d, def, account, 'demo_abc');
    const rotated = (await createVault('rotated-long-random-secret-0123456789'))!;
    expect(await getSecret({ core, vault: rotated }, account.id, 'demo')).toBeNull();
  });
});

describe('registry', () => {
  it('has unique lowercase ids', () => {
    const ids = EXTENSIONS.map((e) => e.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(id).toMatch(/^[a-z][a-z0-9-]{1,30}$/);
    expect(extensionById('vane')?.name).toBe('Vane');
    expect(extensionById('nope')).toBeUndefined();
  });

  it('lists Eolian Touch as built in: its own page, nothing to connect', () => {
    const t = extensionById('touch');
    expect(t?.status).toBe('builtin');
    expect(t?.home).toBe('/dashboard/extensions/touch');
    expect(t?.connect).toBeUndefined();
  });
});
