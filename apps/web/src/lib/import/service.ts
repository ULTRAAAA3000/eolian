import {
  CoreError,
  DEFAULT_LIMITS,
  IMPORT_PREFIX,
  MAX_UPLOAD_BYTES,
  NeedsBuildError,
  hasBlockers,
  prepareSite,
  readArchive,
  runChecks,
  type Core,
  type Finding,
  type NeedsBuild,
  type PreparedSite,
  type Site,
} from '@eolian/core';
import { fetchRepository, parseGitUrl } from './git';

/**
 * "Bring your own site": the one path behind the start page, the dashboard, POST /api/deploy and
 * the import_site agent tool. Who may import and how often is the caller's job.
 */

export type ImportSource = { archive: Uint8Array; label: string } | { gitUrl: string };

export interface ImportInput {
  core: Core;
  source: ImportSource;
  /** Publish into this site (replacing its files); otherwise a new site is created. */
  site?: Site;
  /** Owner of a newly created site. Absent: anonymous, with a claim link. */
  accountId?: string;
  name?: string;
  subdir?: string;
  stripExternalScripts?: boolean;
  author?: 'agent' | 'user';
  fetchImpl?: typeof fetch;
}

export interface Imported {
  site: Site;
  created: boolean;
  /** The published version; null while the owner still has to approve it. */
  version: number | null;
  /** Set with a null version: whether the owner should be told now. */
  notify: boolean;
  /** Commit message of the upload. */
  message: string;
  files: number;
  framework: string | null;
  notes: string[];
  skipped: PreparedSite['skipped'];
  warnings: Finding[];
}

async function prepare(input: ImportInput): Promise<{ prepared: PreparedSite; label: string }> {
  const { source } = input;
  let data: Uint8Array;
  let label: string;
  let subdir = input.subdir?.trim() || undefined;
  if ('gitUrl' in source) {
    const git = parseGitUrl(source.gitUrl);
    data = await fetchRepository(git, input.fetchImpl);
    label = git.repo;
    subdir ??= git.subdir || undefined;
  } else {
    data = source.archive;
    label = source.label;
  }
  const prepared = await prepareSite(await readArchive(data), {
    subdir,
    stripExternalScripts: input.stripExternalScripts,
  });
  return { prepared, label };
}

export async function importWebsite(input: ImportInput): Promise<Imported> {
  const { core } = input;
  const { prepared, label } = await prepare(input);

  let site = input.site;
  let created = false;
  if (!site) {
    // Check first: a refused upload must not leave an empty site behind.
    const findings = await runChecks(
      prepared.files.map((f) => ({
        path: f.path,
        size: f.content.length,
        bytes: async () => f.content,
      })),
      DEFAULT_LIMITS,
      { anonymous: !input.accountId },
    );
    if (hasBlockers(findings)) {
      throw new CoreError('blocked', 'The site did not pass the publish checks.', findings);
    }
    const name = input.name?.trim().slice(0, 80) || prepared.name;
    site = await core.createSite({ name, accountId: input.accountId });
    created = true;
  }
  const message = `${IMPORT_PREFIX}${label}`.slice(0, 200);
  const { commit, warnings, notify } = await core.importSite(site.id, prepared, {
    message,
    author: input.author ?? 'user',
  });
  return {
    site: await core.getSite(site.id),
    created,
    version: commit?.seq ?? null,
    notify: notify ?? false,
    message,
    files: prepared.files.length,
    framework: prepared.framework,
    notes: prepared.notes,
    skipped: prepared.skipped,
    warnings,
  };
}

export interface ImportProblem {
  message: string;
  /** Set when the upload is a source project that has to be built first. */
  build?: NeedsBuild;
  findings: Finding[];
  /** The only blockers are scripts from other hosts, which can be removed on request. */
  canStripScripts: boolean;
}

/** A CoreError in the shape the pages and the API show. Anything else is rethrown. */
export function importProblem(e: unknown): ImportProblem {
  if (!(e instanceof CoreError)) throw e;
  const findings = (e.findings ?? []).filter((f) => f.level === 'block');
  return {
    message: e.message,
    ...(e instanceof NeedsBuildError ? { build: e.build } : {}),
    findings: findings.slice(0, 20),
    canStripScripts: findings.length > 0 && findings.every((f) => f.code === 'C-007'),
  };
}

export const problemText = (p: ImportProblem) =>
  [p.message, ...p.findings.map((f) => `${f.path ? `${f.path}: ` : ''}${f.message}`)].join('\n');

/** Reads the "archive or repository link" fields that the upload forms share. */
export async function sourceFromForm(form: FormData): Promise<ImportSource> {
  const gitUrl = String(form.get('git') ?? '').trim();
  const file = form.get('archive');
  if (file instanceof File && file.size > 0) {
    if (file.size > MAX_UPLOAD_BYTES)
      throw new CoreError('limit', `The file is over ${MAX_UPLOAD_BYTES / 1024 / 1024} MB.`);
    return { archive: new Uint8Array(await file.arrayBuffer()), label: file.name.slice(0, 80) };
  }
  if (gitUrl) return { gitUrl };
  throw new CoreError('invalid', 'Choose a zip file or paste a repository link.');
}
