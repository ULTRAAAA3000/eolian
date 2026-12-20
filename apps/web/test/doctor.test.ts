import { describe, expect, it, vi } from 'vitest';
import type { Report } from '@eolian/doctor';
import { handleMcpRequest } from '../src/lib/doctor/mcp';
import { consume, clientKey } from '../src/lib/doctor/rate-limit';
import { runDoctor, type DoctorDeps } from '../src/lib/doctor/service';
import { MemoryStore } from '../src/lib/doctor/store';
import { diffReports, fixPlan } from '../src/lib/doctor/format';

function fakeReport(domain: string, score: number, status: 'failed' | 'passed' = 'failed'): Report {
  return {
    schemaVersion: 1,
    domain,
    generatedAt: new Date().toISOString(),
    score,
    grade: score > 80 ? 'healthy' : 'broken',
    summary: {
      passed: status === 'passed' ? 1 : 0,
      warning: 0,
      failed: status === 'failed' ? 1 : 0,
      skipped: 0,
    },
    findings: [
      {
        ruleId: 'D-002',
        title: 'Nameservers',
        status,
        message: 'msg',
        fix: status === 'failed' ? { steps: ['Do X', 'Do Y'], agentPrompt: 'p' } : undefined,
      },
    ],
    observation: { secret: 'must not leak' } as never,
  };
}

function deps(score = 40, status: 'failed' | 'passed' = 'failed') {
  const diagnose = vi.fn(async (d: string) => fakeReport(d, score, status));
  const d: DoctorDeps = { store: new MemoryStore(), diagnose: diagnose as never };
  return { d, diagnose };
}

describe('rate limiter', () => {
  it('blocks after the limit and resets in the next window', async () => {
    const store = new MemoryStore();
    const p = { scope: 't', limit: 2, windowSeconds: 60 };
    expect((await consume(store, 'ip', p, 0)).allowed).toBe(true);
    expect((await consume(store, 'ip', p, 1000)).remaining).toBe(0);
    const blocked = await consume(store, 'ip', p, 2000);
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfter).toBe(58);
    expect((await consume(store, 'ip', p, 61_000)).allowed).toBe(true);
    expect((await consume(store, 'other', p, 2000)).allowed).toBe(true);
  });
  it('buckets IPv6 by /64', () => {
    const h = (ip: string) => new Request('https://x', { headers: { 'cf-connecting-ip': ip } });
    expect(clientKey(h('2001:db8:1:2:aaaa::1'))).toBe(clientKey(h('2001:db8:1:2:bbbb::9')));
    expect(clientKey(new Request('https://x'))).toBe('unknown');
  });
});

describe('runDoctor', () => {
  it('rejects invalid domains without scanning', async () => {
    const { d, diagnose } = deps();
    const o = await runDoctor('localhost', 'c', d);
    expect(o).toMatchObject({ ok: false, error: 'invalid_domain' });
    expect(diagnose).not.toHaveBeenCalled();
  });
  it('caches reports, drops the observation, and honours the recheck cooldown', async () => {
    const { d, diagnose } = deps();
    const a = await runDoctor('https://Example.com/', 'c', d);
    expect(a.ok && a.report).not.toHaveProperty('observation');
    const b = await runDoctor('example.com', 'c', d);
    expect(b).toMatchObject({ ok: true, cached: true });
    const c = await runDoctor('example.com', 'c', d, { fresh: true });
    expect(c).toMatchObject({ ok: true, cached: true }); // inside cooldown
    expect(diagnose).toHaveBeenCalledTimes(1);
  });
  it('reports usage events without anything identifying the visitor', async () => {
    const { d } = deps();
    const events: unknown[] = [];
    d.onEvent = async (e) => {
      events.push(e);
    };
    await runDoctor('localhost', 'client-secret-key', d);
    await runDoctor('example.com', 'client-secret-key', d);
    await runDoctor('example.com', 'client-secret-key', d);
    expect(events).toMatchObject([
      { outcome: 'invalid' },
      { outcome: 'scan', domain: 'example.com' },
      { outcome: 'cached', domain: 'example.com' },
    ]);
    expect(JSON.stringify(events)).not.toContain('client-secret-key');
    // a failing sink must never break the scan
    d.onEvent = async () => {
      throw new Error('db down');
    };
    expect((await runDoctor('example.com', 'c', d)).ok).toBe(true);
  });
  it('re-scans after the cooldown and keeps the previous report', async () => {
    const { d, diagnose } = deps();
    await runDoctor('example.com', 'c', d);
    d.config = { recheckCooldownSeconds: 0 };
    const r = await runDoctor('example.com', 'c', d, { fresh: true });
    expect(diagnose).toHaveBeenCalledTimes(2);
    expect(r.ok && r.previous?.score).toBe(40);
  });
  it('rate limits fresh scans per client but not cache hits', async () => {
    const { d } = deps();
    d.config = { scanPolicy: { scope: 'scan', limit: 2, windowSeconds: 600 } };
    expect((await runDoctor('a.com', 'c', d)).ok).toBe(true);
    expect((await runDoctor('b.com', 'c', d)).ok).toBe(true);
    expect(await runDoctor('c.com', 'c', d)).toMatchObject({ ok: false, error: 'rate_limited' });
    expect((await runDoctor('a.com', 'c', d)).ok).toBe(true); // cached
    expect((await runDoctor('c.com', 'other', d)).ok).toBe(true);
  });
  it('reports scan failures', async () => {
    const d: DoctorDeps = {
      store: new MemoryStore(),
      diagnose: (async () => {
        throw new Error('boom');
      }) as never,
    };
    expect(await runDoctor('example.com', 'c', d)).toMatchObject({
      ok: false,
      error: 'scan_failed',
    });
  });
});

describe('format', () => {
  it('builds a fix plan and diff', () => {
    const bad = fakeReport('example.com', 40);
    const good = fakeReport('example.com', 95, 'passed');
    expect(fixPlan(bad)).toContain('1. Do X');
    expect(diffReports(bad, good)).toMatchObject({ fixed: ['D-002'], regressed: [] });
  });
});

const rpc = (d: DoctorDeps, body: unknown) =>
  handleMcpRequest(
    new Request('https://eolian.app/mcp', { method: 'POST', body: JSON.stringify(body) }),
    d,
  );

describe('MCP endpoint', () => {
  it('initializes and lists the three tools', async () => {
    const { d } = deps();
    const init = await (
      await rpc(d, {
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: { protocolVersion: '2025-03-26' },
      })
    ).json();
    expect(init.result.protocolVersion).toBe('2025-03-26');
    const list = await (await rpc(d, { jsonrpc: '2.0', id: 2, method: 'tools/list' })).json();
    expect(list.result.tools.map((t: { name: string }) => t.name)).toEqual([
      'doctor_check',
      'doctor_fix_plan',
      'doctor_recheck',
    ]);
  });
  it('accepts notifications with 202', async () => {
    const { d } = deps();
    const res = await rpc(d, { jsonrpc: '2.0', method: 'notifications/initialized' });
    expect(res.status).toBe(202);
  });
  it('runs tools', async () => {
    const { d } = deps();
    const call = async (name: string) =>
      (
        await (
          await rpc(d, {
            jsonrpc: '2.0',
            id: 3,
            method: 'tools/call',
            params: { name, arguments: { domain: 'example.com' } },
          })
        ).json()
      ).result;
    const check = await call('doctor_check');
    expect(check.content[0].text).toContain('Score: 40/100');
    expect(check.structuredContent.report).not.toHaveProperty('observation');
    expect((await call('doctor_fix_plan')).content[0].text).toContain('Do X');
    d.config = { recheckCooldownSeconds: 0 };
    expect((await call('doctor_recheck')).content[0].text).toContain('Compared with');
  });
  it('returns tool errors, unknown methods and parse errors', async () => {
    const { d } = deps();
    const bad = await (
      await rpc(d, {
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'doctor_check', arguments: { domain: '10.0.0.1' } },
      })
    ).json();
    expect(bad.result.isError).toBe(true);
    const unknown = await (await rpc(d, { jsonrpc: '2.0', id: 1, method: 'nope' })).json();
    expect(unknown.error.code).toBe(-32601);
    const parse = await handleMcpRequest(
      new Request('https://x', { method: 'POST', body: '{' }),
      d,
    );
    expect(parse.status).toBe(400);
    expect((await handleMcpRequest(new Request('https://x'), d)).status).toBe(405);
  });
});
