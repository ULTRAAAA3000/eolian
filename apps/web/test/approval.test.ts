import { describe, expect, it } from 'vitest';
import { renderApprovalEmail } from '../src/lib/cms/approval-email';
import { compare, comparisonPage, type BrowserBinding } from '../src/lib/cms/screenshot';

const urls = { before: null, after: 'https://preview--x.eolian.fyi/' };
const browser = (res: () => Response): BrowserBinding => ({ quickAction: async () => res() });

describe('before/after screenshot', () => {
  it('returns one picture', async () => {
    const png = () =>
      new Response(new Uint8Array([104, 105]), { headers: { 'content-type': 'image/jpeg' } });
    expect(await compare(browser(png), urls, 'phone')).toEqual({
      data: 'aGk=',
      mimeType: 'image/jpeg',
    });
  });

  it('answers in words when the limit is reached or rendering fails', async () => {
    const limited = await compare(
      browser(() => new Response('{}', { status: 429 })),
      urls,
      'phone',
    );
    expect(limited).toMatchObject({ error: expect.stringContaining('limit') });
    const broken = browser(() => {
      throw new Error('down');
    });
    expect(await compare(broken, urls, 'phone')).toHaveProperty('error');
  });

  it('keeps addresses inside their attribute and says when nothing is live', () => {
    const { html } = comparisonPage({ before: null, after: 'https://a/"><script>x' }, 'desktop');
    expect(html).not.toContain('<script>');
    expect(html).toContain('Nothing is published yet.');
  });
});

describe('approval email', () => {
  it('escapes what the agent wrote and links to the review page', () => {
    const mail = renderApprovalEmail({
      siteName: 'Cafe\n<b>',
      message: '<img src=x>',
      url: 'https://dash.eolian.app/dashboard/s/review',
      siteUrl: 'https://eolian.app',
    });
    expect(mail.subject).toBe('Waiting for your OK: Cafe <b>');
    expect(mail.html).not.toContain('<img src=x>');
    expect(mail.text).toContain('https://dash.eolian.app/dashboard/s/review');
  });
});
