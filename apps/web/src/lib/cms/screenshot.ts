import type { Device } from '@eolian/core';

/** The part of Cloudflare Browser Run used here (the `BROWSER` binding, Quick Actions). */
export interface BrowserBinding {
  quickAction(
    action: 'screenshot' | 'content',
    options: Record<string, unknown>,
  ): Promise<Response>;
}

export type Shot = { data: string; mimeType: string } | { error: string };

/** Window the page is laid out in, and how much it is scaled down in the picture. */
const FRAMES = {
  phone: { width: 390, height: 760, scale: 1 },
  desktop: { width: 1280, height: 1500, scale: 0.5 },
} as const;

const GAP = 16;
const LABEL = 36;

const attr = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/**
 * One page with live and draft side by side. One picture instead of two keeps within the render
 * limit of the free plan and costs the agent half the tokens.
 */
export function comparisonPage(
  urls: { before: string | null; after: string },
  device: Device,
): { html: string; width: number; height: number } {
  const f = FRAMES[device];
  const w = f.width * f.scale;
  const h = f.height * f.scale;
  const pane = (label: string, url: string | null) =>
    `<figure><figcaption>${label}</figcaption><div class="s">${
      url
        ? `<iframe src="${attr(url)}" sandbox="allow-scripts allow-same-origin" scrolling="no"></iframe>`
        : '<p>Nothing is published yet.</p>'
    }</div></figure>`;
  const width = w * 2 + GAP * 3;
  const height = h + LABEL + GAP;
  const html = `<!doctype html><meta charset="utf-8"><style>
body{margin:0;width:${width}px;height:${height}px;background:#d9d9d6;display:flex;gap:${GAP}px;padding:0 ${GAP}px;box-sizing:border-box;font:600 15px system-ui,sans-serif;color:#111}
figure{margin:0;width:${w}px}figcaption{height:${LABEL}px;line-height:${LABEL}px}
.s{width:${w}px;height:${h}px;overflow:hidden;background:#fff}
iframe{width:${f.width}px;height:${f.height}px;border:0;transform:scale(${f.scale});transform-origin:0 0}
p{margin:0;padding:24px;font-weight:400}
</style>${pane('Before (live now)', urls.before)}${pane('After (draft)', urls.after)}`;
  return { html, width, height };
}

function base64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000)
    s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

/** A rendering problem is reported in words; the preview link still works without a picture. */
export async function compare(
  browser: BrowserBinding,
  urls: { before: string | null; after: string },
  device: Device,
): Promise<Shot> {
  const page = comparisonPage(urls, device);
  try {
    const res = await browser.quickAction('screenshot', {
      html: page.html,
      viewport: { width: page.width, height: page.height },
      screenshotOptions: { type: 'jpeg', quality: 70 },
      gotoOptions: { waitUntil: 'networkidle2', timeout: 20_000 },
      bestAttempt: true,
    });
    const type = res.headers.get('content-type') ?? '';
    if (!res.ok || !type.startsWith('image/')) {
      await res.body?.cancel();
      return {
        error:
          res.status === 429
            ? 'No screenshot: the render limit is used up for the moment. Use the preview link.'
            : 'No screenshot could be rendered this time. Use the preview link.',
      };
    }
    return { data: base64(new Uint8Array(await res.arrayBuffer())), mimeType: type.split(';')[0]! };
  } catch {
    return { error: 'No screenshot could be rendered this time. Use the preview link.' };
  }
}

/** One public address, photographed as it is. */
export async function shoot(browser: BrowserBinding, url: string, device: Device): Promise<Shot> {
  const phone = device === 'phone';
  try {
    const res = await browser.quickAction('screenshot', {
      url,
      viewport: phone ? { width: 390, height: 760 } : { width: 1280, height: 1500 },
      screenshotOptions: { type: 'jpeg', quality: 60 },
      gotoOptions: { waitUntil: 'networkidle2', timeout: 20_000 },
      bestAttempt: true,
    });
    const type = res.headers.get('content-type') ?? '';
    if (!res.ok || !type.startsWith('image/')) {
      await res.body?.cancel();
      return { error: 'No screenshot could be rendered. Open the page instead.' };
    }
    return { data: base64(new Uint8Array(await res.arrayBuffer())), mimeType: type.split(';')[0]! };
  } catch {
    return { error: 'No screenshot could be rendered. Open the page instead.' };
  }
}
