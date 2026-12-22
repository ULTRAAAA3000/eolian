import { describe, expect, it } from 'vitest';
import { PNG } from './fixtures';
import { setup } from './helpers';

const enc = (s: string) => new TextEncoder().encode(s);

describe('pictures and site facts', () => {
  it('knows where a picture is used and only removes unused ones', async () => {
    const { core } = await setup();
    const s = await core.createSite({ name: 'Cafe' });
    await core.writeDraft(s.id, [
      { path: 'index.html', content: enc('<img src="img/a.png">') },
      { path: 'img/a.png', content: PNG },
      { path: 'img/b.png', content: PNG },
    ]);
    expect((await core.listImages(s.id)).map((i) => [i.path, i.usedIn])).toEqual([
      ['img/a.png', ['index.html']],
      ['img/b.png', []],
    ]);
    await expect(core.removeImage(s.id, 'img/a.png')).rejects.toThrow('still used');
    await core.removeImage(s.id, 'img/b.png');
    expect(await core.listImages(s.id)).toHaveLength(1);
  });

  it('edits site.json without losing other keys or the shape of an address', async () => {
    const { core } = await setup();
    const s = await core.createSite({ name: 'Cafe' });
    const original = {
      name: 'Cafe',
      currency: 'EUR',
      business: { address: { city: 'Brno', street: 'Main 1' }, sameAs: ['https://x.test'] },
    };
    await core.writeDraft(s.id, [{ path: 'site.json', content: enc(JSON.stringify(original)) }]);
    const info = await core.siteInfo(s.id);
    expect(info.address).toBe('Main 1, Brno');
    await core.setSiteInfo(s.id, s.name, { ...info, telephone: '+420 1', aiTraining: false });
    const saved = JSON.parse(
      new TextDecoder().decode(await core.readFile(s.id, 'site.json', 'draft')),
    );
    expect(saved).toEqual({
      ...original,
      business: { ...original.business, telephone: '+420 1' },
      ai: { search: true, training: false },
    });
  });
});
