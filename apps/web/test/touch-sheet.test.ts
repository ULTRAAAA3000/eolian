import { describe, expect, it } from 'vitest';
import { WIDE_ONLY } from '@eolian/core';
import { mergeRules, Sheet } from '../src/lib/touch/sheet';
import frameScript from '../src/lib/touch/frame-script.js?raw';

const wide = { narrow: false, all: false };

describe('Touch sheet', () => {
  it('goes back to the values from before, for every element a change touched', () => {
    const sheet = new Sheet([{ target: '#b', set: { color: 'red' } }]);
    const change = [
      { target: '#a', set: { color: 'blue' } },
      { target: '#b', set: { color: 'blue', opacity: '0.5' } },
    ];
    const undo = sheet.inverse(change);
    sheet.apply(change);
    expect(sheet.values('#b', false)).toEqual({ color: 'blue', opacity: '0.5' });
    sheet.apply(undo);
    expect(sheet.values('#a', false)).toEqual({});
    expect(sheet.values('#b', false)).toEqual({ color: 'red' });
  });

  it('keeps sizes to the screen being looked at, and colours everywhere', () => {
    const sheet = new Sheet([{ target: '#a', phone: true, set: { color: 'red' } }]);
    const set = { width: '50%', color: 'blue' };
    expect(sheet.spread('#a', set, wide)).toEqual([
      { target: '#a', phone: false, set: { color: 'blue', width: '50%' } },
      { target: '#a', phone: true, set: { color: null } },
    ]);
    expect(new Sheet().spread('#a', set, { narrow: true, all: false })).toEqual([
      { target: '#a', phone: false, set: { color: 'blue' } },
      { target: '#a', phone: true, set: { width: '50%' } },
    ]);
    expect(new Sheet().spread('#a', { width: '50%' }, { narrow: true, all: true })).toHaveLength(2);
  });

  it('merges waiting saves without losing a property', () => {
    expect(
      mergeRules([
        { target: '#a', set: { width: '50%', color: 'red' } },
        { target: '#a', phone: false, set: { width: '60%' } },
      ]),
    ).toEqual([{ target: '#a', phone: false, set: { width: '60%', color: 'red' } }]);
  });

  it('splits by screen exactly like the frame, so the preview is what gets saved', () => {
    expect(frameScript).toContain(WIDE_ONLY.source);
  });
});
