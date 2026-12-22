// Runs inside the build container: one upload in, the built folder out. One container serves one
// job and is destroyed afterwards. It holds no secrets and reaches only package registries.
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';

const PORT = Number(process.env.PORT ?? 8080);
const BUILD_TIMEOUT_MS = 8 * 60 * 1000;
const MAX_OUTPUT_BYTES = 25 * 1024 * 1024;
const LOG_TAIL = 8000;
const OUTPUT_DIRS = ['dist/client', 'dist', 'build/client', 'build', 'out', '.output/public'];
const CA = '/etc/cloudflare/certs/cloudflare-containers-ca.crt';

class BuildError extends Error {}

function run(command, args, { cwd, log, deadline }) {
  return new Promise((done, fail) => {
    const child = spawn(command, args, {
      cwd,
      detached: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
        CI: 'true',
        NO_COLOR: '1',
        COREPACK_ENABLE_DOWNLOAD_PROMPT: '0',
        NPM_CONFIG_UPDATE_NOTIFIER: 'false',
        NEXT_TELEMETRY_DISABLED: '1',
        ASTRO_TELEMETRY_DISABLED: '1',
        ...(existsSync(CA) ? { NODE_EXTRA_CA_CERTS: CA } : {}),
      },
    });
    const keep = (data) => (log.text = (log.text + data).slice(-LOG_TAIL));
    child.stdout.on('data', keep);
    child.stderr.on('data', keep);
    const timer = setTimeout(
      () => {
        keep('\nStopped: the build took too long.\n');
        process.kill(-child.pid, 'SIGKILL');
      },
      Math.max(1, deadline - Date.now()),
    );
    child.on('error', (e) => fail(new BuildError(e.message)));
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) done();
      else fail(new BuildError(`"${[command, ...args].join(' ')}" failed.`));
    });
  });
}

/** The folder with package.json: the named one, the top, or the single folder an archive adds. */
async function projectDir(top, subdir) {
  let dir = top;
  if (!existsSync(join(dir, 'package.json'))) {
    const entries = (await readdir(dir, { withFileTypes: true })).filter(
      (e) => e.name !== '__MACOSX' && !e.name.startsWith('.'),
    );
    if (entries.length === 1 && entries[0].isDirectory()) dir = join(dir, entries[0].name);
  }
  if (subdir) {
    const inside = resolve(dir, subdir);
    if (!inside.startsWith(dir + sep)) throw new BuildError('That folder is not in the project.');
    dir = inside;
  }
  if (!existsSync(join(dir, 'package.json'))) throw new BuildError('No package.json found.');
  return dir;
}

export async function build(source, subdir, log = { text: '' }) {
  const work = await mkdtemp(join(tmpdir(), 'build-'));
  const deadline = Date.now() + BUILD_TIMEOUT_MS;
  try {
    const src = join(work, 'src');
    await mkdir(src);
    const archive = join(work, 'upload');
    await writeFile(archive, source);
    const zip = source[0] === 0x50 && source[1] === 0x4b;
    const step = (command, args, cwd) => run(command, args, { cwd, log, deadline });
    await step(
      zip ? 'unzip' : 'tar',
      zip ? ['-qo', archive, '-d', src] : ['-xf', archive, '-C', src],
      work,
    );
    const dir = await projectDir(src, subdir);
    const pkg = JSON.parse(await readFile(join(dir, 'package.json'), 'utf8'));
    if (!pkg.scripts?.build) throw new BuildError('package.json has no "build" script.');

    const manager = existsSync(join(dir, 'pnpm-lock.yaml'))
      ? 'pnpm'
      : existsSync(join(dir, 'yarn.lock'))
        ? 'yarn'
        : 'npm';
    log.text += `Installing with ${manager}\n`;
    await step(
      manager,
      manager === 'npm' ? ['install', '--no-audit', '--no-fund'] : ['install'],
      dir,
    );
    log.text += 'Building\n';
    await step(manager, ['run', 'build'], dir);

    const deps = { ...pkg.dependencies, ...pkg.devDependencies };
    const outputs = [
      ...OUTPUT_DIRS,
      ...(deps.gatsby ? ['public'] : []),
      ...(deps['@11ty/eleventy'] ? ['_site'] : []),
    ];
    const out = outputs.find((d) => existsSync(join(dir, d, 'index.html')));
    if (!out) {
      throw new BuildError(
        deps.next
          ? 'No static output. Set output: "export" in next.config (server features are not supported).'
          : 'The build made no folder with an index.html. Eolian hosts static sites only.',
      );
    }
    const packed = join(work, 'out.tar.gz');
    await step('tar', ['-czhf', packed, '-C', join(dir, out), '.'], work);
    const output = await readFile(packed);
    if (output.length > MAX_OUTPUT_BYTES) throw new BuildError('The built site is over 25 MB.');
    return output;
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://container');
  if (req.method !== 'POST' || url.pathname !== '/build') {
    res.writeHead(200).end('ok');
    return;
  }
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const log = { text: '' };
  try {
    const output = await build(Buffer.concat(chunks), url.searchParams.get('subdir') ?? '', log);
    res.writeHead(200, {
      'content-type': 'application/gzip',
      'x-build-log': Buffer.from(log.text.slice(-3000)).toString('base64'),
    });
    res.end(output);
  } catch (e) {
    res.writeHead(422, { 'content-type': 'application/json' });
    const error = e instanceof BuildError || e instanceof SyntaxError ? e.message : 'Build error.';
    res.end(JSON.stringify({ error, log: log.text }));
  }
});
// Builds answer after minutes, longer than Node's default request timeout.
server.requestTimeout = 0;
server.listen(PORT);
