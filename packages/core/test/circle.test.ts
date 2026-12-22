import { describe, expect, it } from 'vitest';
import {
  areaPath,
  OWNER_VIEWER,
  purgeExpiredSites,
  validateCircleConfig,
  EMPTY_CIRCLE,
  type Core,
  type Viewer,
} from '../src';
import { liveProblem } from '../src/maintenance';
import { enc, setup } from './helpers';

const BASE = 'https://blue-door.eolian.test/';
const page = (title: string, body: string) =>
  `<!doctype html><html lang="en"><head><title>${title}</title><meta name="description" content="${title} page"></head><body>${body}</body></html>`;

async function world() {
  const w = await setup();
  const owner = await w.core.upsertAccount({ googleSub: 'g', email: 'owner@example.com' });
  const site = await w.core.createSite({ name: 'Blue Door', accountId: owner.id });
  const posts = {
    schema: { fields: { title: { type: 'text' }, body: { type: 'markdown' } } },
    pages: {
      path: 'blog',
      item: '_templates/post.html',
      index: '_templates/list.html',
      feed: true,
    },
    items: [
      { id: 'open', title: 'Open post', body: 'Hello everyone' },
      { id: 'secret', title: 'SECRETTITLE', body: 'SECRETBODY' },
    ],
  };
  await w.core.writeDraft(site.id, [
    {
      path: 'index.html',
      content: enc(
        page(
          'Home',
          '<a href="/members">Members</a> <a href="/_circle/signin">Sign in</a> <a href="/blog">Blog</a>',
        ),
      ),
    },
    { path: 'members.html', content: enc(page('MEMBERSONLY', 'hidden lesson')) },
    { path: 'members/lesson.html', content: enc(page('LESSONONE', 'hidden homework')) },
    { path: 'members/plan.txt', content: enc('hidden plan') },
    { path: 'collections/posts.json', content: enc(JSON.stringify(posts)) },
    {
      path: '_templates/post.html',
      content: enc(page('{{title}}', '<h1>{{title}}</h1>{{{body}}}')),
    },
    {
      path: '_templates/list.html',
      content: enc(page('Blog', '{{#items}}<a href="{{url}}">{{title}} {{summary}}</a>{{/items}}')),
    },
  ]);
  await w.core.publish(site.id, { message: 'v1', author: 'user' }).catch((e) => {
    throw new Error(JSON.stringify(e.findings));
  });
  await w.core.circle.save(site.id, {
    groups: ['A1', 'B1'],
    areas: [
      { path: 'members', groups: [] },
      { path: 'blog/secret', groups: ['B1'] },
    ],
  });
  const config = (await w.core.circle.get(site.id))!.config;
  const group = (name: string) => config.groups.find((g) => g.name === name)!.id;
  return { ...w, owner, site, group };
}

async function get(core: Core, id: string, path: string, viewer?: Viewer, accept?: string) {
  const r = await core.serve(id, path, { baseUrl: BASE, viewer, accept });
  return { ...r, text: r.body ? new TextDecoder().decode(r.body) : '' };
}
const member = (...groups: string[]): Viewer => ({ kind: 'member', groups: new Set(groups) });

const SECRETS = /MEMBERSONLY|LESSONONE|hidden |SECRETTITLE|SECRETBODY/;

describe('closed places', () => {
  it('refuses every spelling of a closed address to the public', async () => {
    const { core, site } = await world();
    for (const path of [
      '/members',
      '/members.html',
      '/members.md',
      '/members/',
      '/members/lesson',
      '/members/lesson.html',
      '/members/lesson.md',
      '/members/plan.txt',
      '/members/nothing-here',
      '/Members/Lesson.html',
      '/%6Dembers',
      '/blog/secret',
      '/blog/secret.html',
      '/blog/secret.md',
    ]) {
      const r = await get(core, site.id, path);
      expect([path, r.status, r.locked]).toEqual([path, 401, true]);
      expect(r.text).not.toMatch(SECRETS);
      expect(r.headers['cache-control']).toBe('private, no-store');
      expect(r.headers.etag).toBeUndefined();
    }
    // Asking for Markdown does not go around it.
    expect((await get(core, site.id, '/members', undefined, 'text/markdown')).status).toBe(401);
  });

  it('keeps closed content out of everything public', async () => {
    const { core, site } = await world();
    for (const path of [
      '/',
      '/blog',
      '/blog/open',
      '/blog/feed.xml',
      '/sitemap.xml',
      '/llms.txt',
      '/collections/posts.json',
      '/index.md',
    ]) {
      const r = await get(core, site.id, path);
      expect([path, r.status]).toEqual([path, 200]);
      expect(r.text).not.toMatch(SECRETS);
    }
    expect((await get(core, site.id, '/sitemap.xml')).text).not.toContain('members');
    expect((await get(core, site.id, '/blog')).text).toContain('Open post');
  });

  it('serves a member only their groups, uncached', async () => {
    const { core, site, group } = await world();
    const ok = await get(core, site.id, '/members/lesson', member(group('A1')));
    expect(ok.status).toBe(200);
    expect(ok.text).toContain('LESSONONE');
    expect(ok.headers['cache-control']).toBe('private, no-store');
    expect(ok.headers['cross-origin-resource-policy']).toBe('same-origin');
    expect(ok.headers.etag).toBeUndefined();
    expect((await get(core, site.id, '/blog/secret', member(group('A1')))).status).toBe(403);
    const b = await get(core, site.id, '/blog/secret', member(group('B1')));
    expect(b.text).toContain('SECRETBODY');
    // A public page is the same for everybody, also for a member.
    expect((await get(core, site.id, '/blog', member(group('B1')))).text).not.toMatch(SECRETS);
    expect((await get(core, site.id, '/members', OWNER_VIEWER)).text).toContain('MEMBERSONLY');
  });

  it('never answers a cached tag for a page that became closed', async () => {
    const { core, site } = await world();
    await core.circle.save(site.id, { areas: [] });
    const before = await get(core, site.id, '/members');
    expect(before.status).toBe(200);
    await core.circle.save(site.id, { areas: [{ path: 'members', groups: [] }] });
    const after = await core.serve(site.id, '/members', {
      baseUrl: BASE,
      ifNoneMatch: before.headers.etag,
    });
    expect(after.status).toBe(401);
  });

  it('refuses addresses that must stay public and widens only by the owner', async () => {
    for (const bad of [
      '',
      '/',
      'index',
      'index.html',
      '404.html',
      'sitemap.xml',
      '_circle/x',
      '../x',
    ])
      expect(() => areaPath(bad)).toThrow();
    expect(areaPath('/Lessons/index.html')).toBe('Lessons');
    expect(() =>
      validateCircleConfig({ areas: [{ path: 'a', groups: ['nope'] }] }, EMPTY_CIRCLE),
    ).toThrow();

    const { core, site, group } = await world();
    // An agent closes a new place at once, but opening waits.
    const r = await core.circle.propose(site.id, {
      areas: [
        { path: 'members', groups: [] },
        { path: 'club', groups: ['A1'] },
        { path: 'blog/secret', groups: ['A1', 'B1'] },
        { path: 'members/lesson', groups: ['B1'] },
      ],
    });
    const at = (p: string) => r.config.areas.find((a) => a.path === p)?.groups;
    expect(at('club')).toEqual([group('A1')]);
    expect(at('members/lesson')).toEqual([group('B1')]);
    expect(at('blog/secret')).toEqual([group('B1')]);
    expect(r.waiting).not.toBeNull();
    // Dropping everything changes nothing until the owner says so.
    const drop = await core.circle.propose(site.id, { areas: [], groups: [] });
    expect(drop.config.areas.length).toBeGreaterThan(0);
    expect(drop.config.groups.length).toBe(2);
    expect((await get(core, site.id, '/members')).status).toBe(401);
    const seen = (await core.circle.get(site.id))!.updatedAt;
    await expect(core.circle.resolveProposal(site.id, true, seen - 1)).rejects.toThrow();
    await core.circle.resolveProposal(site.id, true, seen);
    expect((await get(core, site.id, '/members')).status).toBe(200);
  });

  it('never reopens a place that was closed while the owner was editing', async () => {
    const { core, site } = await world();
    const seen = (await core.circle.get(site.id))!.updatedAt;
    await core.circle.propose(site.id, {
      areas: [
        { path: 'members', groups: [] },
        { path: 'club', groups: [] },
      ],
    });
    await expect(
      core.circle.save(site.id, { areas: [{ path: 'members', groups: [] }] }, seen),
    ).rejects.toThrow(/Reload/);
    const areas = (await core.circle.get(site.id))!.config.areas.map((a) => a.path);
    expect(areas).toContain('club');
    // Two agents at once: both closings hold.
    await Promise.all(
      ['one', 'two'].map((path) => core.circle.propose(site.id, { areas: [{ path, groups: [] }] })),
    );
    const after = (await core.circle.get(site.id))!.config.areas.map((a) => a.path);
    expect(after).toEqual(expect.arrayContaining(['members', 'club', 'one', 'two']));
  });

  it('stops an agent from publishing closed content at an open address', async () => {
    const { core, site, blobs } = await world();
    void blobs;
    const long = page('MOVED', 'x'.repeat(300));
    await core.writeDraft(site.id, [{ path: 'members/long.html', content: enc(long) }]);
    await core.publish(site.id, { message: 'v2', author: 'user' });
    await core.writeDraft(site.id, [{ path: 'free.html', content: enc(long) }]);
    const agent = await core.checkDraft(site.id);
    expect(agent.find((f) => f.code === 'C-025')?.level).toBe('block');
    const owner = await core.checkDraft(site.id, { owner: true });
    expect(owner.find((f) => f.code === 'C-025')?.level).toBe('warn');
    await expect(core.publish(site.id, { message: 'v3', author: 'agent' })).rejects.toThrow();
  });

  it('does not take the sign-in page or a closed link for a broken site', async () => {
    const { core, site } = await world();
    const problem = await liveProblem({ id: site.id, slug: site.slug }, async (s, path) => {
      const r = await core.serve(s.id, path);
      return {
        status: r.status,
        contentType: r.headers['content-type'],
        body: r.body ? new TextDecoder().decode(r.body) : undefined,
      };
    });
    expect(problem).toBeNull();
    expect((await core.checkDraft(site.id)).filter((f) => f.code === 'C-001')).toEqual([]);
  });

  it('erases people and their files with the site', async () => {
    const { core, db, blobs, site } = await world();
    const m = await core.circle.addMember(site.id, { email: 'Ann@Example.com', name: 'Ann' });
    const file = await core.circle.addFile(site.id, m.id, {
      name: '../notes.txt',
      content: enc('for Ann'),
    });
    expect(file.name).toBe('notes.txt');
    await core.createSite({ name: 'Other' });
    await purgeExpiredSites({ db, blobs });
    await core.deleteSite((await core.getSite(site.id)).accountId!, site.id);
    expect(await blobs.get(`circle/${site.id}/${file.id}`)).toBeNull();
    const left = await db
      .prepare(`SELECT COUNT(*) AS n FROM circle_members`)
      .first<{ n: number }>();
    expect(left?.n).toBe(0);
  });
});
