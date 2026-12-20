import { describe, expect, it } from 'vitest';
import { stateOf } from '../src/lib/cms/cloudflare';

const cfg = { token: 't', zoneId: 'z', target: 'domains.eolian.site' };

describe('custom hostname state', () => {
  it('is pending until both hostname and certificate are active', () => {
    const s = stateOf(
      { id: 'h1', hostname: 'www.a.com', status: 'pending', ssl: { status: 'pending_validation' } },
      cfg,
    );
    expect(s.status).toBe('pending');
    expect(s.dnsRecords[0]).toEqual({
      type: 'CNAME',
      name: 'www.a.com',
      value: 'domains.eolian.site',
    });
    expect(
      stateOf(
        { id: 'h1', hostname: 'a.com', status: 'active', ssl: { status: 'pending_issuance' } },
        cfg,
      ).status,
    ).toBe('pending');
    expect(
      stateOf({ id: 'h1', hostname: 'a.com', status: 'active', ssl: { status: 'active' } }, cfg),
    ).toMatchObject({ status: 'active', error: null });
  });

  it('reports failures and ownership TXT records', () => {
    const s = stateOf(
      {
        id: 'h2',
        hostname: 'a.com',
        status: 'pending',
        ownership_verification: { type: 'txt', name: '_cf-custom-hostname.a.com', value: 'abc' },
        ssl: { status: 'validation_timed_out' },
      },
      cfg,
    );
    expect(s.status).toBe('failed');
    expect(s.error).toBeTruthy();
    expect(s.dnsRecords).toContainEqual({
      type: 'TXT',
      name: '_cf-custom-hostname.a.com',
      value: 'abc',
    });
  });
});
