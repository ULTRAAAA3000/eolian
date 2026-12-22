export const MAX_PATH_LENGTH = 200;

/**
 * Site paths are relative, forward-slash, no traversal, no hidden files (except .well-known).
 * Returns an error message, or null when valid.
 */
export function validatePath(path: unknown): string | null {
  if (typeof path !== 'string' || path.length === 0) return 'Path must be a non-empty string.';
  if (path.length > MAX_PATH_LENGTH) return `Path is longer than ${MAX_PATH_LENGTH} characters.`;
  if (path.startsWith('/')) return 'Path must be relative (no leading "/").';
  if (path.endsWith('/')) return 'Path must name a file, not a folder.';
  // eslint-disable-next-line no-control-regex
  if (/[\\\u0000-\u001f\u007f]/.test(path))
    return 'Path contains a backslash or control character.';
  for (const seg of path.split('/')) {
    if (seg === '') return 'Path contains an empty segment ("//").';
    if (seg === '.' || seg === '..') return 'Path must not contain "." or ".." segments.';
    if (seg.startsWith('.') && seg !== '.well-known') return 'Hidden files are not allowed.';
  }
  return null;
}

const TYPES: Record<string, string> = {
  html: 'text/html; charset=utf-8',
  htm: 'text/html; charset=utf-8',
  css: 'text/css; charset=utf-8',
  js: 'text/javascript; charset=utf-8',
  mjs: 'text/javascript; charset=utf-8',
  json: 'application/json; charset=utf-8',
  txt: 'text/plain; charset=utf-8',
  xml: 'application/xml; charset=utf-8',
  md: 'text/markdown; charset=utf-8',
  svg: 'image/svg+xml',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
  ico: 'image/x-icon',
  woff: 'font/woff',
  woff2: 'font/woff2',
  pdf: 'application/pdf',
};

export function extensionOf(path: string): string {
  const name = path.slice(path.lastIndexOf('/') + 1);
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
}

export function contentTypeOf(path: string): string {
  return TYPES[extensionOf(path)] ?? 'application/octet-stream';
}

/** Site paths that can answer a request path, in priority order. */
export function candidates(requestPath: string): string[] {
  let p = requestPath;
  try {
    p = decodeURIComponent(p);
  } catch {
    return [];
  }
  p = p.replace(/^\/+/, '');
  if (p === '') return ['index.html'];
  if (p.endsWith('/')) return [`${p}index.html`];
  const last = p.slice(p.lastIndexOf('/') + 1);
  return last.includes('.') ? [p] : [p, `${p}.html`, `${p}/index.html`];
}
