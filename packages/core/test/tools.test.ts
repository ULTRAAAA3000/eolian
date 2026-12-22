import { PNG } from './fixtures';
import { describe, expect, it } from 'vitest';
import { callTool, toolList } from '../src';
import { PAGE, setup, toolCtx } from './helpers';

describe('agent tools', () => {
  it('exposes no way to write live or skip checks', () => {
    const names = toolList().map((t) => t.name);
    expect(names).not.toContain('live_write');
    for (const t of toolList()) {
      const props = Object.keys((t.inputSchema as { properties?: object }).properties ?? {});
      expect(props).not.toContain('skip_checks');
      expect(props).not.toContain('force');
    }
  });

  it('runs the whole flow: create, write, check, publish, history, rollback', async () => {
    const { core } = await setup();
    const ctx = toolCtx(core);
    const created = await callTool(ctx, 'site_create', { name: 'Cafe' });
    expect(created.isError).toBeFalsy();
    const site = (created.structuredContent as { site: { id: string } }).site;
    const c = { site: site.id };

    const w = await callTool(ctx, 'draft_write', {
      ...c,
      files: [
        { path: 'index.html', content: PAGE('Cafe', '<img src="logo.png">') },
        {
          path: 'logo.png',
          content: Buffer.from(PNG).toString('base64'),
          encoding: 'base64',
        },
      ],
    });
    expect(w.isError).toBeFalsy();

    const chk = await callTool(ctx, 'draft_check', c);
    expect(chk.structuredContent).toMatchObject({ canPublish: true, blockers: 0 });

    const pub = await callTool(ctx, 'publish', { ...c, message: 'Launch' });
    expect(pub.content[0]!.text).toContain('Published version 1');

    const bad = await callTool(ctx, 'draft_write', {
      ...c,
      files: [{ path: 'index.html', content: PAGE('Cafe', '<a href="/nope">x</a>') }],
    });
    expect(bad.isError).toBeFalsy();
    const blocked = await callTool(ctx, 'publish', { ...c, message: 'Oops' });
    expect(blocked.isError).toBe(true);
    expect(blocked.content[0]!.text).toContain('C-001');

    await callTool(ctx, 'draft_discard', c);
    await callTool(ctx, 'draft_write', {
      ...c,
      files: [{ path: 'index.html', content: PAGE('Cafe v2', '<img src="logo.png">') }],
    });
    await callTool(ctx, 'publish', { ...c, message: 'Second' });

    const hist = await callTool(ctx, 'history', c);
    expect(hist.content[0]!.text).toContain('#2');
    const rb = await callTool(ctx, 'rollback', { ...c, seq: 1 });
    expect(rb.content[0]!.text).toContain('Restored version 1 as new version 3');
    expect((await callTool(ctx, 'rollback', { ...c, seq: 99 })).isError).toBe(true);

    const read = await callTool(ctx, 'file_read', { ...c, path: 'index.html', ref: 'live' });
    expect(read.content[0]!.text).toContain('<title>Cafe</title>');
    expect(read.structuredContent).toMatchObject({ untrusted: true });
  });

  it('turns domain errors into tool errors and rejects unknown tools and sites', async () => {
    const { core } = await setup();
    const ctx = toolCtx(core);
    expect((await callTool(ctx, 'nope')).isError).toBe(true);
    expect((await callTool(ctx, 'files_list', { site: 'missing' })).content[0]!.text).toBe(
      'Unknown site.',
    );
    const created = await callTool(ctx, 'site_create', { name: 'X' });
    const site = (created.structuredContent as { site: { id: string } }).site.id;
    const r = await callTool(ctx, 'draft_write', { site, files: [{ path: '../x', content: 'a' }] });
    expect(r.isError).toBe(true);
    expect((await callTool(ctx, 'publish', { site, message: 'x' })).isError).toBe(true);
    expect(
      (
        await callTool(ctx, 'draft_write', {
          site,
          files: [{ path: 'a', content: '@@', encoding: 'base64' }],
        })
      ).isError,
    ).toBe(true);
  });
});
