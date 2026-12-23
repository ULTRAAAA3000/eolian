import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { breadcrumbLd } from '../src/lib/seo';
import { SITEMAP } from '../src/lib/site';

describe('sitemap', () => {
  it('gives every guide the date its page shows', () => {
    const guides = SITEMAP.filter((p) => p.path.startsWith('/guides/'));
    expect(guides.length).toBeGreaterThan(0);
    for (const g of guides) {
      const page = readFileSync(new URL(`../src/pages${g.path}.astro`, import.meta.url), 'utf8');
      expect(page, g.path).toContain(`updated="${g.lastmod}"`);
    }
  });
});

describe('breadcrumbs', () => {
  it('puts a guide under Guides', () => {
    const ld = breadcrumbLd('/guides/website-not-working/', 'Not working', undefined);
    expect(ld.itemListElement.map((i) => i.item)).toEqual([
      'https://eolian.app/',
      'https://eolian.app/guides',
      'https://eolian.app/guides/website-not-working',
    ]);
  });
});
