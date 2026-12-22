import { describe, expect, it } from 'vitest';
import { ago, needsOf, trend, weekday, type HomeSite } from '../src/lib/cms/home';

const card = (name: string, over: Partial<HomeSite> = {}): HomeSite => ({
  site: { id: name, name, liveCommitId: 'c1' } as HomeSite['site'],
  daily: [],
  week: 0,
  before: 0,
  leads: 0,
  head: null,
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

  it('compares weeks, names days and says how long ago', () => {
    expect(trend(59, 50)).toBe('+18%');
    expect(trend(25, 50)).toBe('-50%');
    expect(trend(5, 0)).toBeNull();
    expect(weekday('2026-12-22')).toBe('Tue');
    expect(ago(0, 5 * 60_000)).toBe('5 min ago');
    expect(ago(0, 30 * 3_600_000)).toBe('yesterday');
  });
});
