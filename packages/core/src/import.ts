import { readTar } from './archive';
import { DEFAULT_LIMITS, type Limits } from './checks';
import { CoreError } from './errors';
import { blocks, startTags } from './html';
import { safeFile } from './files';
import { validatePath, extensionOf } from './paths';
import { inflate, isZip, readZip, type ArchiveEntry } from './zip';
import { SHRINK_MAX_INPUT, isShrinkable } from './shrink';

/**
 * Turns an uploaded project (zip, tar, tar.gz) into the files of a static site.
 *
 * Eolian runs no code from uploads. So the job here is to find what is already a website: the
 * build output of a project, or the project itself when it is plain HTML. A source project that
 * still has to be built is reported as such, with the steps, instead of being published broken.
 */

export interface PreparedSite {
  files: { path: string; content: Uint8Array }[];
  /** Name to use when a site has to be created for this upload. */
  name: string;
  /** Folder of the archive the site was taken from ('' = the top). */
  root: string;
  framework: string | null;
  /** Single-page app: unknown page addresses show index.html. */
  spa: boolean;
  /** True when the upload had no site.json and one was written for it. */
  generatedSiteJson: boolean;
  /** Files left out on purpose, with the reason (short list). */
  skipped: { path: string; reason: string }[];
  /** Things changed on the way in, in words for the owner. */
  notes: string[];
}

export interface NeedsBuild {
  framework: string | null;
  command: string;
  output: string;
  /** Extra step some frameworks need before their build gives static files. */
  setup?: string;
}

export class NeedsBuildError extends CoreError {
  constructor(public readonly build: NeedsBuild) {
    super(
      'invalid',
      `This is ${build.framework ? `a ${build.framework} project` : 'a source project'} that has not been built yet. ` +
        `${build.setup ? `${build.setup} ` : ''}Run "${build.command}" and upload the "${build.output}" folder.`,
    );
  }
}

export const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;

export interface PrepareOptions {
  /** Folder inside the archive to publish, e.g. "site". */
  subdir?: string;
  /** Remove <script src> tags that point to other hosts instead of failing the checks. */
  stripExternalScripts?: boolean;
  limits?: Limits;
}

/** Output folders of the usual build tools, in the order they are tried. */
const OUTPUT_DIRS = ['dist/client', 'dist', 'build/client', 'build', 'out', '.output/public'];

const SKIPPED_DIRS = new Set(['node_modules', '__MACOSX']);

/** Project files that are not part of a website. Only applied next to a package.json. */
const PROJECT_FILES =
  /^(package(-lock)?\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lockb?|tsconfig[\w.-]*\.json|[\w.-]+\.config\.[cm]?[jt]s|components\.json|README(\.\w+)?|LICENSE(\.\w+)?|Dockerfile|Makefile)$/i;

/** Never published, wherever they are: agent notes and other hosts' settings. */
const PRIVATE_FILES =
  /(^|\/)(CLAUDE\.md|AGENTS\.md|GEMINI\.md|_redirects|_headers|vercel\.json|netlify\.toml|wrangler\.(toml|jsonc?)|Thumbs\.db)$/i;

/** Editor helper that Lovable puts into index.html; it has no job on a published site. */
const EDITOR_SCRIPTS =
  /\bsrc\s*=\s*["']https?:\/\/(?:cdn\.)?(?:gpteng\.co|lovable\.(?:dev|app))\/[^"']*["']/i;

const EXTERNAL_SCRIPT = /\bsrc\s*=\s*["'](?:https?:)?\/\/[^"']*["']/i;

/** Takes out the empty `<script src="...">` elements whose address matches. */
function removeScripts(html: string, src: RegExp, removed: () => void): string {
  const close = /\s*<\/script>\s*/iy;
  let out = '';
  let at = 0;
  for (const t of startTags(html, 'script')) {
    if (t.start < at || !src.test(t.tag)) continue;
    close.lastIndex = t.end;
    if (!close.test(html)) continue;
    out += html.slice(at, t.start);
    at = close.lastIndex;
    removed();
  }
  return out + html.slice(at);
}

/** A tag of that name whose text matches. */
const hasTag = (html: string, name: string, re: RegExp) =>
  startTags(html, name).some((t) => re.test(t.tag));

const dec = new TextDecoder();
const enc = new TextEncoder();

/** Files of an uploaded archive. Nothing is unpacked from a zip until it is read. */
export async function readArchive(
  data: Uint8Array,
  limits: Limits = DEFAULT_LIMITS,
): Promise<ArchiveEntry[]> {
  if (data.length > MAX_UPLOAD_BYTES)
    throw new CoreError('limit', `The upload is over ${MAX_UPLOAD_BYTES / 1024 / 1024} MB.`);
  if (isZip(data)) return readZip(data);
  const tar =
    data[0] === 0x1f && data[1] === 0x8b
      ? await inflate(data, 'gzip', limits.maxTotalBytes * 2)
      : data;
  try {
    const bounds = {
      maxFiles: limits.maxFiles * 4,
      maxFileBytes: Math.max(SHRINK_MAX_INPUT, limits.maxFileBytes),
      maxTotalBytes: limits.maxTotalBytes * 2,
    };
    // prepareSite judges the files itself, so that refusals are reported for zip and tar alike.
    return readTar(tar, bounds, { keepRefused: true }).files.map((f) => ({
      path: f.path,
      size: f.content.length,
      read: async () => f.content,
    }));
  } catch (e) {
    if (e instanceof CoreError && e.code === 'invalid')
      throw new CoreError('invalid', 'Upload a .zip, .tar or .tar.gz archive of the site.');
    throw e;
  }
}

/** Removes the single top folder that GitHub downloads and "compress folder" add. */
function stripTop(entries: ArchiveEntry[]): ArchiveEntry[] {
  const real = entries.filter((e) => !e.path.startsWith('__MACOSX/') && !/(^|\/)\./.test(e.path));
  const top = real[0]?.path.split('/')[0];
  if (!top || !real.every((e) => e.path.startsWith(`${top}/`))) return entries;
  return entries
    .filter((e) => e.path.startsWith(`${top}/`))
    .map((e) => ({ path: e.path.slice(top.length + 1), size: e.size, read: () => e.read() }));
}

interface Pkg {
  name?: string;
  scripts?: Record<string, string>;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
}

function frameworkOf(pkg: Pkg): string | null {
  const deps = { ...pkg.dependencies, ...pkg.devDependencies };
  if (deps.next) return 'Next.js';
  if (deps.astro) return 'Astro';
  if (deps.nuxt) return 'Nuxt';
  if (deps['@sveltejs/kit']) return 'SvelteKit';
  if (deps.gatsby) return 'Gatsby';
  if (deps['@11ty/eleventy']) return 'Eleventy';
  if (deps['lovable-tagger']) return 'Lovable (Vite)';
  if (deps.vite) return 'Vite';
  if (deps['react-scripts']) return 'Create React App';
  return null;
}

function buildSteps(framework: string | null): NeedsBuild {
  const base = { framework, command: 'npm install && npm run build', output: 'dist' };
  if (framework === 'Next.js')
    return {
      ...base,
      output: 'out',
      setup: 'Set output: "export" in next.config (server features are not supported).',
    };
  if (framework === 'Create React App') return { ...base, output: 'build' };
  if (framework === 'Gatsby' || framework === 'Eleventy')
    return { ...base, output: framework === 'Gatsby' ? 'public' : '_site' };
  if (framework === 'Nuxt')
    return { ...base, command: 'npm install && npx nuxt generate', output: '.output/public' };
  if (framework === 'SvelteKit')
    return { ...base, output: 'build', setup: 'Use @sveltejs/adapter-static.' };
  return base;
}

/** Does this index.html load sources that only a bundler understands? */
const isUnbuilt = (html: string) =>
  hasTag(html, 'script', /\bsrc\s*=\s*["'](?:\.?\/)?src\/[^"']+["']/i) ||
  hasTag(html, 'script', /\bsrc\s*=\s*["'][^"']+\.(?:tsx|ts|jsx)["']/i) ||
  /%PUBLIC_URL%/.test(html);

/** An empty mount point plus a script: the page is drawn in the browser. */
const isAppShell = (html: string) => {
  const close = /\s*<\/div>/iy;
  return (
    startTags(html, 'div').some((t) => {
      close.lastIndex = t.end;
      return /\bid\s*=\s*["'](?:root|app|__next)["']/i.test(t.tag) && close.test(html);
    }) && /<script\b/i.test(html)
  );
};

const dirOf = (path: string) => (path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '');

export async function prepareSite(
  input: ArchiveEntry[],
  options: PrepareOptions = {},
): Promise<PreparedSite> {
  const limits = options.limits ?? DEFAULT_LIMITS;
  const all = stripTop(input).filter((e) => !e.path.split('/').some((s) => SKIPPED_DIRS.has(s)));
  const byPath = new Map(all.map((e) => [e.path, e]));
  const textOf = async (path: string) => dec.decode(await byPath.get(path)!.read());

  const subdir = options.subdir?.replace(/^\/+|\/+$/g, '') ?? '';
  const at = (dir: string, name: string) => (dir ? `${dir}/${name}` : name);
  const project = subdir && byPath.has(at(subdir, 'package.json')) ? subdir : subdir ? null : '';

  let pkg: Pkg | null = null;
  if (project !== null && byPath.has(at(project, 'package.json'))) {
    try {
      pkg = JSON.parse(await textOf(at(project, 'package.json'))) as Pkg;
    } catch {
      pkg = {};
    }
  }
  const framework = pkg ? frameworkOf(pkg) : null;

  // ---- find the folder that is the website ----------------------------------------------------
  let root: string | null = null;
  if (pkg) {
    const base = project ?? '';
    const outputs = [
      ...OUTPUT_DIRS,
      ...(framework === 'Gatsby' ? ['public'] : []),
      ...(framework === 'Eleventy' ? ['_site'] : []),
    ];
    root = outputs.map((d) => at(base, d)).find((d) => byPath.has(`${d}/index.html`)) ?? null;
    if (root === null) {
      // No build output. A plain static site that merely has a package.json is fine as it is.
      const index = at(base, 'index.html');
      const plain = byPath.has(index) && !pkg.scripts?.build && !isUnbuilt(await textOf(index));
      if (!plain) throw new NeedsBuildError(buildSteps(framework));
      root = base;
    }
  } else if (byPath.has(at(subdir, 'index.html'))) {
    root = subdir;
  } else {
    const found = [...byPath.keys()]
      .filter((p) => /(^|\/)index\.html$/.test(p) && (!subdir || p.startsWith(`${subdir}/`)))
      .map(dirOf)
      .sort((a, b) => a.split('/').length - b.split('/').length);
    const depth = found[0]?.split('/').length;
    const top = found.filter((d) => d.split('/').length === depth);
    if (top.length === 1) root = top[0]!;
    else if (top.length > 1)
      throw new CoreError(
        'invalid',
        `Several folders look like websites (${top.slice(0, 5).join(', ')}). Upload one of them, or name it in the folder field.`,
      );
  }
  if (root === null)
    throw new CoreError(
      'invalid',
      'No index.html found. Upload the built website: the folder that has index.html in it.',
    );
  if (isUnbuilt(await textOf(at(root, 'index.html'))))
    throw new NeedsBuildError(buildSteps(framework ?? 'Vite'));

  // ---- take its files --------------------------------------------------------------------------
  const skipped: PreparedSite['skipped'] = [];
  const skip = (path: string, reason: string) => {
    if (skipped.length < 50) skipped.push({ path, reason });
  };
  const chosen: { path: string; entry: ArchiveEntry }[] = [];
  let total = 0;
  for (const e of all) {
    if (root && !e.path.startsWith(`${root}/`)) continue;
    const path = root ? e.path.slice(root.length + 1) : e.path;
    if (path.split('/').some((s) => s.startsWith('.') && s !== '.well-known')) continue;
    if (PRIVATE_FILES.test(path)) {
      skip(path, 'not part of a website');
      continue;
    }
    if (pkg && root === (project ?? '') && !path.includes('/') && PROJECT_FILES.test(path))
      continue;
    if (extensionOf(path) === 'map') {
      skip(path, 'source map');
      continue;
    }
    const invalid = validatePath(path);
    if (invalid) {
      skip(path, invalid);
      continue;
    }
    // A heavy photo is made lighter as it is stored; the limit on the result applies there.
    const cap = isShrinkable(path)
      ? Math.max(SHRINK_MAX_INPUT, limits.maxFileBytes)
      : limits.maxFileBytes;
    if (e.size > cap)
      throw new CoreError(
        'limit',
        `${path} is larger than ${cap / 1024 / 1024} MB, the limit for one file.`,
      );
    total += e.size;
    chosen.push({ path, entry: e });
    if (chosen.length > limits.maxFiles)
      throw new CoreError('limit', `The site has more than ${limits.maxFiles} files.`);
    if (total > limits.maxTotalBytes)
      throw new CoreError('limit', `The site is over ${limits.maxTotalBytes / 1024 / 1024} MB.`);
  }

  const notes: string[] = [];
  const files: PreparedSite['files'] = [];
  const seen = new Set<string>();
  let editorScripts = false;
  let strippedScripts = 0;
  const refused: string[] = [];
  // Last entry wins for a repeated name, as when unpacking.
  for (const { path, entry } of [...chosen].reverse()) {
    if (seen.has(path)) continue;
    seen.add(path);
    let content = await entry.read();
    if (/\.html?$/i.test(path)) {
      const html = dec.decode(content);
      let next = removeScripts(html, EDITOR_SCRIPTS, () => (editorScripts = true));
      if (options.stripExternalScripts)
        next = removeScripts(next, EXTERNAL_SCRIPT, () => strippedScripts++);
      if (next !== html) content = enc.encode(next);
    }
    // One file a site may not hold is left out; it must not sink the whole upload.
    try {
      files.push({ path, content: safeFile(path, content) });
    } catch (e) {
      if (!(e instanceof CoreError) || path === 'index.html') throw e;
      skip(path, e.message);
      refused.push(path);
    }
  }
  files.reverse();
  if (refused.length)
    notes.push(
      `Left out ${refused.length} file(s) a site may not hold: ${refused.reverse().slice(0, 5).join(', ')}.`,
    );
  if (editorScripts) notes.push('Removed the Lovable editor script.');
  if (strippedScripts) notes.push(`Removed ${strippedScripts} script tag(s) from other hosts.`);

  // ---- name, single-page app, site.json --------------------------------------------------------
  const index = dec.decode(files.find((f) => f.path === 'index.html')!.content);
  const htmlPages = files.filter((f) => /\.html?$/i.test(f.path) && f.path !== '404.html').length;
  const spa = htmlPages === 1 && isAppShell(index);
  if (spa) notes.push('Single-page app: every page address opens the app.');

  const title = blocks(index, 'title')[0]?.inner.split('<')[0]!.trim();
  const pkgName =
    pkg?.name && !/^(vite_react|my-v0|vite-project|my-app)/i.test(pkg.name) ? pkg.name : '';
  const name = (title || pkgName || 'My site').replace(/\s+/g, ' ').slice(0, 80);

  let generatedSiteJson = false;
  if (!files.some((f) => f.path === 'site.json')) {
    generatedSiteJson = true;
    const json = { name, ...(spa ? { fallback: 'index.html' } : {}) };
    files.push({ path: 'site.json', content: enc.encode(`${JSON.stringify(json, null, 2)}\n`) });
  }

  return { files, name, root, framework, spa, generatedSiteJson, skipped, notes };
}
