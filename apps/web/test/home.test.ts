import { describe, expect, it } from 'vitest';
import { ago, needsOf, sparkline, type HomeSite } from '../src/lib/cms/home';

const card = (name: string, over: Partial<HomeSite> = {}): HomeSite => ({
  site: { id: name, name, liveCommitId: 'c1' } as HomeSite['site'],
  daily: [],
  week: 0,
  fresh: 0,
  changes: 0,
  waiting: false,
  touched: 0,
  ...over,
});

describe('home page', () => {
  it('lists approvals before messages before drafts', () => {
    const needs = needsOf([
      card('a', { changes: 2 }),
      card('b', { fresh: 1 }),
      card('c', { waiting: true, changes: 1 }),
    ]);
    expect(needs.map((n) => n.kind)).toEqual(['approval', 'messages', 'draft']);
    expect(needs[1]?.text).toBe('1 new message on b');
    expect(needs[0]?.href).toBe('/dashboard/c/review');
  });

  it('draws a quiet week flat and says how long ago', () => {
    expect(sparkline([0, 0], 10, 30)).toBe('0.0,28.0 10.0,28.0');
    expect(ago(0, 5 * 60_000)).toBe('5 min ago');
    expect(ago(0, 30 * 3_600_000)).toBe('yesterday');
  });
});
