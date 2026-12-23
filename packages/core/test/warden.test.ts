import { describe, expect, it } from 'vitest';
import { buildReport, siteSignals, STALE_DAYS } from '../src/warden';
import { scanPage } from '../src/warden/scan';
import { addLang, unlockZoom, addToFooter } from '../src/warden/fixes';
import { parsePassport } from '../src/warden/store';
import { RULES } from '../src/warden/rules';
import type { Passport } from '../src/warden/types';

const NOW = Date.parse('2026-12-24T00:00:00Z');

const page = (body: string, head = '<title>Shop</title>') =>
  `<!doctype html><html lang="en"><head>${head}</head><body>${body}</body></html>`;

const signals = (html: string, headScripts: { extensionId: string }[] = []) =>
  siteSignals({ pages: [{ path: 'index.html', html }], styles: [], headScripts, legal: {} });

const eu: Passport = {
  base: 'CZ',
  markets: ['EU'],
  sells: ['services'],
  consumers: true,
  online: true,
  kids: false,
  small: true,
};

const item = (html: string, id: string, passport: Passport | null = eu) =>
  buildReport(signals(html), { passport, now: NOW }).items.find((i) => i.id === id);

describe('warden rules', () => {
  it('each rule has a source and a check date', () => {
    for (const r of RULES) {
      expect(r.sources.length, r.id).toBeGreaterThan(0);
      for (const s of r.sources) expect(s.url, r.id).toMatch(/^https:\/\//);
      expect(r.verified, r.id).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(!!(r.check || r.question || r.manual), r.id).toBe(true);
    }
    expect(new Set(RULES.map((r) => r.id)).size).toBe(RULES.length);
  });

  it('without a passport only the universal layer runs', () => {
    const report = buildReport(signals(page('<p>Hi</p>')), { passport: null, now: NOW });
    expect(report.layers).toEqual(['WORLD']);
    expect(report.items.map((i) => i.id)).not.toContain('withdrawal-button');
    expect(report.items.every((i) => i.sources.every((s) => s.layer === 'WORLD'))).toBe(true);
  });

  it('says when there are no rules for a country', () => {
    const report = buildReport(signals(page('')), {
      passport: { ...eu, base: 'UA', markets: ['OTHER'] },
      now: NOW,
    });
    expect(report.unlayered).toBe(true);
    expect(report.layers).toEqual(['WORLD']);
  });

  it('finds missing alt, labels, names, language and locked zoom', () => {
    const html =
      '<html><head><title>x</title><meta name="viewport" content="width=device-width, user-scalable=no"></head>' +
      '<body><img src="a.png"><img src="b.png" alt=""><input name="q"><input type="hidden" name="h">' +
      '<input name="_gotcha"><label>Ok <input name="ok"></label><a href="/x"><i></i></a><button></button></body></html>';
    const s = scanPage('index.html', html);
    expect(s).toMatchObject({
      lang: '',
      zoomBlocked: true,
      imagesNoAlt: 1,
      fieldsNoLabel: 1,
      unnamedControls: 2,
    });
  });

  it('a clean page raises no accessibility findings', () => {
    const report = buildReport(
      signals(page('<img src="a.png" alt="A cake"><a href="mailto:a@b.cz">Write</a>')),
      { passport: eu, now: NOW },
    );
    const bad = report.items.filter((i) => i.state === 'violated').map((i) => i.id);
    expect(bad).not.toContain('images-alt');
    expect(bad).not.toContain('page-language');
    expect(bad).not.toContain('control-names');
  });

  it('asks for a withdrawal function in the EU and keeps asking about the confirmation', () => {
    expect(item(page('<p>Order now</p>'), 'withdrawal-button')?.state).toBe('violated');
    const found = item(page('<a href="/w">Withdraw from contract here</a>'), 'withdrawal-button');
    expect(found?.state).toBe('ask');
    expect(item(page(''), 'withdrawal-button', { ...eu, consumers: false })).toBeUndefined();
  });

  it('an answer counts until what it was about changes', () => {
    const html = page('<del>100 Kč</del> 80 Kč');
    const first = item(html, 'honest-discount')!;
    expect(first.state).toBe('ask');
    const answers = {
      'honest-discount': { value: 'yes' as const, rev: 1, evidence: first.evidence, at: 1 },
    };
    const again = (h: string) =>
      buildReport(signals(h), { passport: eu, answers, now: NOW }).items.find(
        (i) => i.id === 'honest-discount',
      )!;
    expect(again(html).state).toBe('ok');
    expect(again(page('<del>150 Kč</del> 80 Kč')).state).toBe('ask');
  });

  it('only a failed automatic check can block, and a stale rule cannot', () => {
    const run = (now: number) =>
      buildReport(signals(page('<img src="a.png">')), {
        passport: eu,
        blockers: ['images-alt', 'total-price'],
        now,
      }).items;
    expect(run(NOW).find((i) => i.id === 'images-alt')).toMatchObject({ blocking: true });
    expect(run(NOW).find((i) => i.id === 'total-price')).toMatchObject({ blocking: false });
    const late = run(NOW + (STALE_DAYS + 2) * 86_400_000);
    expect(late.find((i) => i.id === 'images-alt')).toMatchObject({ stale: true, blocking: false });
  });

  it('cookie services need a banner', () => {
    const html = page('<iframe src="https://www.youtube.com/embed/x" title="v"></iframe>');
    expect(item(html, 'cookie-consent')?.state).toBe('violated');
    const banner = buildReport(signals(html, [{ extensionId: 'gladnod' }]), {
      passport: eu,
      now: NOW,
    }).items.find((i) => i.id === 'cookie-consent');
    expect(banner?.state).toBe('ok');
  });

  it('writes fixes into a page', () => {
    expect(addLang('<html><body></body></html>', 'cs')).toBe(
      '<html lang="cs"><body></body></html>',
    );
    expect(addLang('<html lang="en"></html>', 'cs')).toBeNull();
    expect(
      unlockZoom(
        '<meta name="viewport" content="width=device-width, maximum-scale=1, user-scalable=no">',
      ),
    ).toBe('<meta name="viewport" content="width=device-width">');
    expect(addToFooter('<footer>a</footer>', '<p>w</p>')).toBe('<footer>a<p>w</p>\n</footer>');
  });

  it('reads a passport from a form and refuses an empty market', () => {
    expect(() => parsePassport({ markets: [] })).toThrow();
    expect(parsePassport({ base: 'uk', markets: ['UK', 'MOON'], sells: ['goods'] })).toMatchObject({
      base: 'GB',
      markets: ['UK'],
      sells: ['goods'],
    });
  });
});
