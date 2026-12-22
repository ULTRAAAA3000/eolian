import { CoreError } from './errors';
import { extensionOf } from './paths';
import type { PageDeps } from './pages';

/** The pictures of a site, and the few site-wide facts the owner keeps in site.json. */

const IMAGE = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'svg', 'ico']);
const TEXT = new Set(['html', 'htm', 'css', 'js', 'mjs', 'json', 'xml', 'md', 'txt', 'svg']);
const td = new TextDecoder();
const te = new TextEncoder();

export const isImagePath = (path: string) => IMAGE.has(extensionOf(path));

export interface ImageInfo {
  path: string;
  size: number;
  hash: string;
  /** Files that mention this picture. */
  usedIn: string[];
}

/** Business facts used for search results and AI answers (see the AI readability files). */
export interface SiteInfo {
  description: string;
  businessType: string;
  telephone: string;
  email: string;
  address: string;
  openingHours: string;
  /** Whether AI search may quote the site, and whether it may be used to train models. */
  aiSearch: boolean;
  aiTraining: boolean;
}

export function createMedia(d: PageDeps) {
  async function listImages(siteId: string): Promise<ImageInfo[]> {
    const files = await d.listFiles(siteId, 'draft');
    const texts: { path: string; body: string }[] = [];
    for (const f of files) {
      if (!TEXT.has(extensionOf(f.path)) || f.size > 1_000_000) continue;
      const body = td.decode(await d.readFile(siteId, f.path, 'draft'));
      texts.push({ path: f.path, body });
    }
    return files
      .filter((f) => isImagePath(f.path))
      .map((f) => {
        const name = f.path.slice(f.path.lastIndexOf('/') + 1);
        const needles = [name, encodeURI(name)];
        return {
          path: f.path,
          size: f.size,
          hash: f.hash,
          usedIn: texts
            .filter((t) => t.path !== f.path && needles.some((n) => t.body.includes(n)))
            .map((t) => t.path),
        };
      });
  }

  /** Removes a picture from the draft, unless something still shows it. */
  async function removeImage(siteId: string, path: string): Promise<void> {
    const image = (await listImages(siteId)).find((i) => i.path === path);
    if (!image) throw new CoreError('not_found', 'Picture not found.');
    if (image.usedIn.length) {
      throw new CoreError(
        'conflict',
        `This picture is still used in ${image.usedIn.slice(0, 3).join(', ')}.`,
      );
    }
    await d.writeDraft(siteId, [{ path, delete: true }]);
  }

  async function siteJson(siteId: string): Promise<Record<string, unknown>> {
    const has = (await d.listFiles(siteId, 'draft')).some((f) => f.path === 'site.json');
    if (!has) return {};
    try {
      const v = JSON.parse(td.decode(await d.readFile(siteId, 'site.json', 'draft')));
      return typeof v === 'object' && v !== null && !Array.isArray(v) ? v : {};
    } catch {
      throw new CoreError('invalid', 'site.json is not valid JSON. Ask your agent to fix it.');
    }
  }

  const obj = (v: unknown): Record<string, unknown> =>
    typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
  const str = (v: unknown) => (typeof v === 'string' ? v : '');

  async function siteInfo(siteId: string): Promise<SiteInfo> {
    const j = await siteJson(siteId);
    const b = obj(j.business);
    const ai = obj(j.ai);
    const a = b.address;
    const hours = b.openingHours;
    return {
      description: str(j.description),
      businessType: str(b.type),
      telephone: str(b.telephone),
      email: str(b.email),
      address:
        typeof a === 'string'
          ? a
          : ['street', 'postalCode', 'city', 'region', 'country']
              .map((k) => str(obj(a)[k]))
              .filter(Boolean)
              .join(', '),
      openingHours: Array.isArray(hours) ? hours.filter(Boolean).join('; ') : str(hours),
      aiSearch: ai.search !== false,
      aiTraining: ai.training !== false,
    };
  }

  /**
   * Saves the facts into site.json, keeping every other key. A field left as it was keeps its
   * original shape (a structured address stays structured).
   */
  async function setSiteInfo(siteId: string, siteName: string, next: SiteInfo): Promise<void> {
    const before = await siteInfo(siteId);
    const j = await siteJson(siteId);
    const b = obj(j.business);
    const clip = (s: string) => s.trim().slice(0, 500);
    const put = (target: Record<string, unknown>, key: string, was: string, now: string) => {
      if (clip(now) === was) return;
      if (clip(now)) target[key] = clip(now);
      else delete target[key];
    };
    put(j, 'description', before.description, next.description);
    put(b, 'type', before.businessType, next.businessType);
    put(b, 'telephone', before.telephone, next.telephone);
    put(b, 'email', before.email, next.email);
    put(b, 'address', before.address, next.address);
    put(b, 'openingHours', before.openingHours, next.openingHours);
    if (Object.keys(b).length) j.business = b;
    else delete j.business;
    if (next.aiSearch !== before.aiSearch || next.aiTraining !== before.aiTraining) {
      j.ai = { ...obj(j.ai), search: next.aiSearch, training: next.aiTraining };
    }
    if (typeof j.name !== 'string' || !j.name.trim()) j.name = siteName;
    await d.writeDraft(siteId, [
      { path: 'site.json', content: te.encode(JSON.stringify(j, null, 2) + '\n') },
    ]);
  }

  return { listImages, removeImage, siteInfo, setSiteInfo };
}
