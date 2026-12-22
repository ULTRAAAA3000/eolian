import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8');

describe('the phone menu on the landing page', () => {
  it('has a style for the class that the script toggles to open it', () => {
    expect(read('scripts/landing.ts')).toContain("menu?.classList.toggle('show', open)");
    expect(read('styles/landing.css')).toMatch(/\.sheetmenu\.show\s*\{\s*display: flex;/);
  });
});
