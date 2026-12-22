import {
  CoreError,
  buildSourceKey,
  prepareSite,
  readArchive,
  type BlobStore,
  type BuildJob,
  type Builds,
  type Core,
} from '@eolian/core';

export interface RunDeps {
  core: Core;
  builds: Builds;
  blobs: BlobStore;
  /** Sends the source to a fresh build container. */
  build(job: BuildJob, source: Uint8Array): Promise<Response>;
}

const decodeLog = (value: string | null) => {
  if (!value) return '';
  return new TextDecoder().decode(Uint8Array.from(atob(value), (c) => c.charCodeAt(0)));
};

/** Builds one claimed job and publishes it. Every outcome is written on the job. */
export async function runBuild(job: BuildJob, deps: RunDeps): Promise<void> {
  let log = '';
  try {
    const source = await deps.blobs.get(buildSourceKey(job.id));
    if (!source) throw new CoreError('not_found', 'The upload is gone. Send it again.');
    const res = await deps.build(job, source);
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { error?: string; log?: string };
      log = body.log ?? '';
      throw new CoreError('invalid', body.error ?? 'The build container did not answer.');
    }
    log = decodeLog(res.headers.get('x-build-log'));
    // The result is an upload like any other: same file rules, checks and owner approval.
    const prepared = await prepareSite(await readArchive(new Uint8Array(await res.arrayBuffer())), {
      stripExternalScripts: job.stripExternalScripts,
      limits: await deps.core.siteLimits(),
    });
    const { commit } = await deps.core.importSite(job.siteId, prepared, {
      message: job.message,
      author: job.author,
    });
    await deps.builds.finish(
      job.id,
      commit ? { status: 'done', version: commit.seq, log } : { status: 'awaiting_approval', log },
    );
  } catch (e) {
    let error = 'Something went wrong on our side. Try again.';
    if (e instanceof CoreError) {
      const blocked = (e.findings ?? []).filter((f) => f.level === 'block').slice(0, 5);
      error = [e.message, ...blocked.map((f) => `${f.path ?? ''} ${f.message}`.trim())].join(' ');
    } else console.error('build failed', job.id, e);
    await deps.builds.finish(job.id, { status: 'failed', error, log });
  }
}
