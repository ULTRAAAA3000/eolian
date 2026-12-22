import { describe, expect, it } from 'vitest';
import { analyzeAbuse, REVIEW_SCORE } from '../src/checks/abuse';
import { enc, PAGE, setup } from './helpers';

const report = (path: string, body: string, anonymous = false, slug = 'cafe-1') =>
  analyzeAbuse([{ path, size: body.length, bytes: async () => enc(body) }], { anonymous, slug });
const blocked = async (body: string, anonymous = false) =>
  (await report('index.html', body, anonymous)).blockers.map((b) => b.code);

const PASSWORD = '<form><input type="password" name="p"></form>';

describe('security: ways around the phishing checks', () => {
  it('reads a password field that does not call itself one', async () => {
    for (const field of [
      '<input type="pass&#119;ord">',
      '<input type="text" name="password">',
      '<input autocomplete="current-password">',
      '<input name="code" style="-webkit-text-security: disc">',
    ]) {
      expect(await blocked(PAGE('In', field), true), field).toEqual(['password_field']);
    }
  });

  it('reads a brand name written to fool a reader', async () => {
    for (const title of ['PayP\u0430l login', 'Pay&#80;al', 'Pay\u200bPal', 'ＰａｙＰａｌ']) {
      expect(await blocked(PAGE(title, PASSWORD)), title).toContain('brand_credentials');
    }
    expect(await blocked(PAGE('Login', `<img src="l.png" alt="PayPal">${PASSWORD}`))).toContain(
      'brand_credentials',
    );
    expect(await blocked(PAGE('Login', `<img src="f.png" alt="Facebook">${PASSWORD}`))).toEqual([]);
    expect(await blocked(PAGE('Кафе у моста', PASSWORD))).toEqual([]);
  });

  it('queues a full-screen frame of another site and a brand in an unclaimed address', async () => {
    const frame = '<iframe src="https://evil.example/l" style="width:100%;height:100vh"></iframe>';
    expect((await report('index.html', PAGE('x', frame), true)).score).toBeGreaterThanOrEqual(
      REVIEW_SCORE,
    );
    const map = '<iframe src="https://maps.example/" width="600" height="400"></iframe>';
    expect((await report('index.html', PAGE('x', map), true)).signals).toEqual([]);
    expect((await report('index.html', PAGE('x'), true, 'paypal-help-1a2b')).score).toBe(
      REVIEW_SCORE,
    );
  });

  it('does not show in a preview what could not be published', async () => {
    const { core } = await setup();
    const site = await core.createSite({ name: 'x' });
    await core.writeDraft(site.id, [
      { path: 'index.html', content: enc(PAGE('PayPal', PASSWORD)) },
      { path: 'about.html', content: enc(PAGE('About')) },
    ]);
    const preview = (path: string) => core.serve(site.id, path, { ref: 'draft' });
    const refused = await preview('/');
    expect(refused.status).toBe(404);
    expect(new TextDecoder().decode(refused.body!)).not.toContain('password');
    expect((await preview('/about')).status).toBe(200);
  });
});
