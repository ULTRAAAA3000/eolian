import { Container, ContainerProxy, getContainer } from '@cloudflare/containers';
import {
  applyMigrations,
  createBuilds,
  createCore,
  type ImagesBinding,
  r2BlobStore,
  type R2BucketLike,
  type SqlDatabase,
} from '@eolian/core';
import { runBuild } from './run';

// Needed by the outbound allow list.
export { ContainerProxy };

/** Same as maxInstances in cloudflare.config.ts. */
const CONCURRENT = 2;

/** A container for one build. Uploads run code here, so it gets no secrets and little network. */
export class Builder extends Container {
  override defaultPort = 8080;
  override sleepAfter = '10m';
  override enableInternet = false;
  override interceptHttps = true;
  override allowedHosts = [
    'registry.npmjs.org',
    'registry.yarnpkg.com',
    'repo.yarnpkg.com',
    'fonts.googleapis.com',
    'fonts.gstatic.com',
  ];
}

interface Env {
  CMS_DB: SqlDatabase;
  CMS_FILES: R2BucketLike;
  IMAGES?: ImagesBinding;
}

type Namespace = Parameters<typeof getContainer<Builder>>[0];

export default {
  async scheduled(_event: unknown, env: Env, ctx: { exports: unknown }) {
    await applyMigrations(env.CMS_DB);
    const blobs = r2BlobStore(env.CMS_FILES);
    const builds = createBuilds({ db: env.CMS_DB, blobs });
    await builds.heartbeat();
    const job = await builds.claim(CONCURRENT);
    if (!job) return;
    const container = getContainer<Builder>(
      (ctx.exports as { Builder: Namespace }).Builder,
      job.id,
    );
    try {
      await runBuild(job, {
        builds,
        blobs,
        core: createCore({ db: env.CMS_DB, blobs, images: env.IMAGES }),
        build: (j, source) =>
          container.fetch(
            new Request(`http://builder/build?subdir=${encodeURIComponent(j.subdir)}`, {
              method: 'POST',
              body: source as BodyInit,
            }),
          ),
      });
    } finally {
      // Billed by the second, and nothing of one upload may meet the next.
      await container.destroy();
    }
  },
};
