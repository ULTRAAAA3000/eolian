import { attrOf, parseHtml, walk } from '../html';

/**
 * What a site does with visitor data, read from its own pages. Only what can be seen in the HTML:
 * a script that collects data on its own is not detected, which is why the texts stay drafts.
 */
export interface SiteFeatures {
  /** Field names of the forms that post to Eolian. */
  formFields: string[];
  hasForms: boolean;
  /** Third-party services the pages load, in a stable order. */
  services: Service[];
  cookieBanner: boolean;
  /** Online booking (Slot) collects names and addresses on this site. */
  booking: boolean;
  /** Price requests (Quote) collect names, addresses and photos on this site. */
  quote?: boolean;
  /** A closed part (Circle) with sign-in by email. */
  members: boolean;
  /** False when the owner switched off the email copy of form messages. */
  formMail?: boolean;
  /** Host of the address the owner has form messages forwarded to (webhook). */
  webhookHost?: string;
}

export interface Service {
  id: string;
  name: string;
  privacy: string;
  /** Loading it sets cookies or similar storage that needs consent in the EU. */
  consent: boolean;
}

const KNOWN: (Service & { host: RegExp })[] = [
  {
    id: 'google-fonts',
    name: 'Google Fonts',
    privacy: 'https://policies.google.com/privacy',
    consent: false,
    host: /(^|\.)fonts\.(googleapis|gstatic)\.com$/,
  },
  {
    id: 'youtube',
    name: 'YouTube',
    privacy: 'https://policies.google.com/privacy',
    consent: true,
    host: /(^|\.)(youtube\.com|youtu\.be|ytimg\.com)$/,
  },
  {
    id: 'vimeo',
    name: 'Vimeo',
    privacy: 'https://vimeo.com/privacy',
    consent: true,
    host: /(^|\.)vimeo\.com$/,
  },
  {
    id: 'google-maps',
    name: 'Google Maps',
    privacy: 'https://policies.google.com/privacy',
    consent: true,
    host: /(^|\.)(maps\.google\.com|maps\.googleapis\.com)$/,
  },
  {
    id: 'google-analytics',
    name: 'Google Analytics / Tag Manager',
    privacy: 'https://policies.google.com/privacy',
    consent: true,
    host: /(^|\.)(googletagmanager\.com|google-analytics\.com)$/,
  },
  {
    id: 'meta',
    name: 'Meta (Facebook, Instagram)',
    privacy: 'https://www.facebook.com/privacy/policy/',
    consent: true,
    host: /(^|\.)(facebook\.(com|net)|instagram\.com)$/,
  },
  {
    id: 'spotify',
    name: 'Spotify',
    privacy: 'https://www.spotify.com/legal/privacy-policy/',
    consent: true,
    host: /(^|\.)spotify\.com$/,
  },
];

/** Elements whose address makes the visitor's browser contact that server on page load. */
const LOADS: Record<string, string> = {
  script: 'src',
  iframe: 'src',
  img: 'src',
  link: 'href',
  video: 'src',
  audio: 'src',
  source: 'src',
};

export function detectFeatures(
  pages: string[],
  styles: string[],
  headScripts: { extensionId: string }[],
): SiteFeatures {
  const fields = new Set<string>();
  const found = new Set<string>();
  let hasForms = false;
  let booking = headScripts.some((s) => s.extensionId === 'slot');
  let quote = headScripts.some((s) => s.extensionId === 'quote');
  let members = false;
  const seen = (url: string) => {
    let u: URL;
    try {
      u = new URL(url, 'https://site.invalid/');
    } catch {
      return;
    }
    // Google Maps embeds live on www.google.com/maps.
    if (/(^|\.)google\.[a-z.]+$/.test(u.hostname) && u.pathname.startsWith('/maps'))
      found.add('google-maps');
    for (const k of KNOWN) if (k.host.test(u.hostname)) found.add(k.id);
  };
  for (const html of pages) {
    walk(parseHtml(html), (el) => {
      if (attrOf(el, 'data-eolian-booking') !== undefined) booking = true;
      if (attrOf(el, 'data-eolian-quote') !== undefined) quote = true;
      if (el.name === 'a' && /^\/?_circle\//.test(attrOf(el, 'href') ?? '')) members = true;
      const attr = LOADS[el.name];
      // A <link> only loads something for stylesheets and preloads, not for canonical or alternate.
      const loads =
        el.name !== 'link' || /stylesheet|preload|preconnect/i.test(attrOf(el, 'rel') ?? '');
      const url = attr ? (attrOf(el, attr) ?? attrOf(el, 'data-src')) : undefined;
      if (url && loads) seen(url);
      if (el.name === 'form') {
        const action = attrOf(el, 'action') ?? '';
        if (/^(https?:\/\/[^/]+)?\/f\/[^/]+\/[^/?#]+/.test(action)) {
          hasForms = true;
          walk(el, (child) => {
            const name = attrOf(child, 'name');
            const type = (attrOf(child, 'type') ?? '').toLowerCase();
            if (
              name &&
              !name.startsWith('_') &&
              /^(input|textarea|select)$/.test(child.name) &&
              type !== 'hidden' &&
              type !== 'submit'
            )
              fields.add(name.slice(0, 40));
            return true;
          });
        }
      }
      return el.name !== 'svg';
    });
  }
  for (const css of styles) {
    for (const m of css.matchAll(/(?:url\(|@import\s+)\s*['"]?(https?:\/\/[^'")\s]+)/gi))
      seen(m[1]!);
  }
  return {
    hasForms,
    formFields: [...fields].slice(0, 20),
    services: KNOWN.filter((k) => found.has(k.id)).map(({ id, name, privacy, consent }) => ({
      id,
      name,
      privacy,
      consent,
    })),
    cookieBanner: headScripts.some((s) => s.extensionId === 'gladnod'),
    booking,
    quote,
    members,
  };
}
