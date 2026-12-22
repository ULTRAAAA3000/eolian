import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { internalDashPath, publicDashPath } from '../src/lib/hosts';

/**
 * On the dash origin the middleware serves /dashboard/... pages under short addresses, but the
 * Worker only runs for an address some route claims. Without one the page is a 404 in production
 * while /dashboard/... works everywhere else.
 */
const pages = fileURLToPath(new URL('../src/pages', import.meta.url));

const files = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? files(join(dir, e.name)) : [join(dir, e.name)],
  );

const routeOf = (file: string) =>
  file
    .slice(pages.length)
    .replace(/\.(astro|ts)$/, '')
    .replace(/\/index$/, '') || '/';

const matcher = (route: string) =>
  new RegExp(
    `^${route
      .split('/')
      .slice(1)
      .map((part) =>
        part.startsWith('[...')
          ? '(?:/.*)?'
          : part.startsWith('[')
            ? '/[^/]+'
            : `/${part.replace(/\./g, '\\.')}`,
      )
      .join('')}/?$`,
  );

describe('short dashboard addresses', () => {
  const routes = files(pages).map(routeOf);
  const shortRoutes = routes.filter((r) => !r.startsWith('/dashboard')).map(matcher);
  const dashboard = routes.filter((r) => r.startsWith('/dashboard/'));

  it.each(dashboard)('%s has a route under its short address', (route) => {
    const path = publicDashPath(route.replace(/\[[^\]]+\]/g, 'x'));
    expect(internalDashPath(path)).not.toBeNull();
    expect(shortRoutes.some((m) => m.test(path))).toBe(true);
  });
});
