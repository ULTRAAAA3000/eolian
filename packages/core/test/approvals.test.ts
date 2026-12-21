import { describe, expect, it } from 'vitest';
import { deleteSiteData } from '../src/maintenance';
import { callTool, type ToolContext } from '../src/tools';
import { dec, enc, PAGE, setup, toolCtx } from './helpers';

async function owned() {
  const s = await setup();
  const site = await s.core.createSite({ name: 'Cafe', accountId: 'acc_1' });
  await s.core.writeDraft(site.id, [{ path: 'index.html', content: enc(PAGE('One')) }]);
  return { ...s, site };
}

const rev = async (core: Awaited<ReturnType<typeof owned>>['core'], id: string) =>
  (await core.draftStatus(id)).rev;

describe('publish approval', () => {
  it('refuses an agent publish on an owned site until the owner approves', async () => {
    const { core, site } = await owned();
    await expect(core.publish(site.id, { message: 'Go' })).rejects.toMatchObject({
      code: 'blocked',
    });
    expect((await core.requestPublish(site.id, { message: 'Go' })).notify).toBe(true);
    expect((await core.getSite(site.id)).liveCommitId).toBeNull();

    const { commit } = await core.approvePublish(site.id, await rev(core, site.id));
    expect(commit).toMatchObject({ author: 'agent', message: 'Go', seq: 1 });
    expect(await core.publishRequest(site.id)).toMatchObject({ status: 'published', commitSeq: 1 });
    // One OK, one publish.
    await expect(core.approvePublish(site.id, 1)).rejects.toMatchObject({ code: 'conflict' });
  });

  it('publishes nothing when the draft changed after the owner looked', async () => {
    const { core, site } = await owned();
    await core.requestPublish(site.id, { message: 'Go' });
    const seen = await rev(core, site.id);
    await core.writeDraft(site.id, [{ path: 'index.html', content: enc(PAGE('Swapped')) }]);
    await expect(core.approvePublish(site.id, seen)).rejects.toMatchObject({ code: 'conflict' });
    expect((await core.getSite(site.id)).liveCommitId).toBeNull();
    expect(await core.publishRequest(site.id)).toMatchObject({ status: 'pending' });
  });

  it('does not accept an OK given to a draft that was thrown away and started over', async () => {
    const { core, site } = await owned();
    await core.requestPublish(site.id, { message: 'Go' });
    const seen = await rev(core, site.id);
    await core.discardDraft(site.id);
    await core.writeDraft(site.id, [{ path: 'index.html', content: enc(PAGE('Other')) }]);
    await core.requestPublish(site.id, { message: 'Go' });
    await expect(core.approvePublish(site.id, seen)).rejects.toMatchObject({ code: 'conflict' });
    expect((await core.getSite(site.id)).liveCommitId).toBeNull();
  });

  it('keeps the draft and the note when the owner sends changes back', async () => {
    const { core, site } = await owned();
    await core.requestPublish(site.id, { message: 'Go' });
    await core.rejectPublish(site.id, '  Bigger phone number  ');
    expect(await core.publishRequest(site.id)).toMatchObject({
      status: 'rejected',
      note: 'Bigger phone number',
    });
    expect((await core.draftStatus(site.id)).exists).toBe(true);
    await expect(core.approvePublish(site.id, 1)).rejects.toMatchObject({ code: 'conflict' });
  });

  it('tells the owner once, not on every retry', async () => {
    const { core, site } = await owned();
    expect((await core.requestPublish(site.id, { message: 'a' })).notify).toBe(true);
    expect((await core.requestPublish(site.id, { message: 'b' })).notify).toBe(false);
  });

  it('closes the request when the owner publishes or the draft is thrown away', async () => {
    const a = await owned();
    await a.core.requestPublish(a.site.id, { message: 'Go' });
    await a.core.publish(a.site.id, { message: 'Mine', author: 'user' });
    expect(await a.core.publishRequest(a.site.id)).toMatchObject({ status: 'published' });

    const b = await owned();
    await b.core.requestPublish(b.site.id, { message: 'Go' });
    await b.core.discardDraft(b.site.id);
    expect(await b.core.publishRequest(b.site.id)).toBeNull();
  });

  it('asks nobody on unclaimed sites and on sites set to auto', async () => {
    const { core, site } = await owned();
    await core.setPublishMode(site.id, 'auto');
    await core.publish(site.id, { message: 'Go' });

    const anon = await core.createSite({ name: 'Anon' });
    await core.writeDraft(anon.id, [{ path: 'index.html', content: enc(PAGE()) }]);
    await core.publish(anon.id, { message: 'Go' });
  });

  it('does not let an agent restore an old version of a protected site', async () => {
    const { core, site } = await owned();
    const first = await core.publish(site.id, { message: '1', author: 'user' });
    await core.writeDraft(site.id, [{ path: 'index.html', content: enc(PAGE('Two')) }]);
    await core.publish(site.id, { message: '2', author: 'user' });
    await expect(core.rollback(site.id, { toCommitId: first.commit.id })).rejects.toMatchObject({
      code: 'blocked',
    });
    await core.rollback(site.id, { toCommitId: first.commit.id, author: 'user' });
  });

  it('can still delete a site with a request on it', async () => {
    const { core, site, db, blobs } = await owned();
    await core.requestPublish(site.id, { message: 'Go' });
    await deleteSiteData({ db, blobs }, site.id);
    expect(await core.publishRequest(site.id)).toBeNull();
  });
});

describe('draft preview', () => {
  it('opens the draft and stops working once it is published', async () => {
    const { core, site } = await owned();
    const label = (await core.previewLabel(site.id))!;
    expect(label).toMatch(/^preview--[0-9a-f]{32}$/);
    expect(await core.previewLabel(site.id)).toBe(label);
    expect(await core.siteIdForPreview(label)).toBe(site.id);
    const page = await core.serve(site.id, '/', { ref: 'draft' });
    expect(dec(page.body!)).toContain('One');
    expect(page.headers['referrer-policy']).toBe('no-referrer');

    await core.publish(site.id, { message: 'Go', author: 'user' });
    expect(await core.siteIdForPreview(label)).toBeNull();
    expect(await core.previewLabel(site.id)).toBeNull();
    expect(await core.siteIdForPreview('preview--nope')).toBeNull();
  });
});

describe('unclaimed sites', () => {
  it('give an unchecked draft no public address', async () => {
    const { core } = await setup();
    const site = await core.createSite({ name: 'Anon' });
    await core.writeDraft(site.id, [{ path: 'index.html', content: enc(PAGE()) }]);
    expect(await core.previewLabel(site.id)).toBeNull();
    const ctx = toolCtx(core, site.id);
    ctx.urls.preview = async (s) => core.previewLabel(s.id);
    const r = await callTool(ctx, 'draft_preview', {});
    expect(r.isError).toBe(true);
  });
});

describe('agent tools', () => {
  const ctxFor = (core: ToolContext['core'], id: string) => {
    const sent: string[] = [];
    const ctx: ToolContext = {
      ...toolCtx(core, id),
      urls: {
        live: (s) => `https://${s.slug}.example.site/`,
        preview: async (s) => {
          const label = await core.previewLabel(s.id);
          return label && `https://${label}.example.site/`;
        },
        review: (s) => `https://dash.example.app/dashboard/${s.id}/review`,
      },
      notifyApproval: async (_s, message) => void sent.push(message),
    };
    return { ctx, sent };
  };
  const said = (r: Awaited<ReturnType<typeof callTool>>) => r.content[0].text;

  it('publish asks the owner and publish_status reports the answer', async () => {
    const { core, site } = await owned();
    const { ctx, sent } = ctxFor(core, site.id);
    const asked = await callTool(ctx, 'publish', { message: 'Opening hours' });
    expect(asked.isError).toBeUndefined();
    expect(asked.structuredContent).toMatchObject({
      status: 'awaiting_approval',
      reviewUrl: `https://dash.example.app/dashboard/${site.id}/review`,
    });
    expect(said(asked)).toContain('NOT PUBLISHED');
    expect(sent).toEqual(['Opening hours']);

    const waiting = await callTool(ctx, 'publish_status', {});
    expect(waiting.structuredContent).toMatchObject({ status: 'awaiting_approval' });
    await core.rejectPublish(site.id, 'No');
    expect((await callTool(ctx, 'publish_status', {})).structuredContent).toMatchObject({
      status: 'rejected',
      note: 'No',
    });
  });

  it('publish still refuses a draft that fails the checks', async () => {
    const { core, site } = await owned();
    await core.writeDraft(site.id, [{ path: 'index.html', content: enc('<a href="x.html">') }]);
    const { ctx, sent } = ctxFor(core, site.id);
    expect((await callTool(ctx, 'publish', { message: 'Go' })).isError).toBe(true);
    expect(sent).toEqual([]);
    expect(await core.publishRequest(site.id)).toBeNull();
  });

  it('draft_preview gives the link, the changes and a picture when the host can render', async () => {
    const { core, site } = await owned();
    const { ctx } = ctxFor(core, site.id);
    const plain = await callTool(ctx, 'draft_preview', {});
    expect(said(plain)).toContain('added: index.html');
    expect(plain.structuredContent?.previewUrl).toContain('preview--');

    let asked: unknown;
    ctx.screenshot = async (_s, urls, device) => {
      asked = { urls, device };
      return { data: 'aGk=', mimeType: 'image/jpeg' };
    };
    const shot = await callTool(ctx, 'draft_preview', { page: '//evil.example/x' });
    expect(shot.content[1]).toEqual({ type: 'image', data: 'aGk=', mimeType: 'image/jpeg' });
    expect(shot.structuredContent).toBeUndefined();
    expect((await callTool(ctx, 'draft_preview', { page: '../../admin' })).isError).toBe(true);
    // The page argument stays a path inside the preview address.
    expect((asked as { urls: { after: string } }).urls.after).toMatch(
      /^https:\/\/preview--[0-9a-f]{32}\.example\.site\/evil\.example\/x$/,
    );
  });
});
