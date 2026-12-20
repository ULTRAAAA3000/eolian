declare module 'cloudflare:workers' {
  export const env: Record<string, unknown>;
}

declare namespace App {
  interface Locals {
    /** Set by src/middleware.ts for signed-in /admin requests. */
    admin?: {
      // eslint-disable-next-line @typescript-eslint/consistent-type-imports
      deps: import('./lib/admin/auth').AdminDeps;
      // eslint-disable-next-line @typescript-eslint/consistent-type-imports
      ctx: import('./lib/admin/auth').AdminContext;
    };
  }
}
