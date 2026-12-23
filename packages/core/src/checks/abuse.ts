/**
 * Abuse signals in site files (phishing, credential and wallet theft). Deterministic, no network.
 *
 * Two outcomes on purpose. `block` stops a publish and is told to the agent: only patterns a
 * legitimate static page has no use for. `review` is silent (naming the trigger would teach a
 * phisher what to avoid) and only puts the site into the owner's moderation queue.
 */

import { decodeEntities } from '../html';

export interface AbuseContext {
  /** Unclaimed sites have no accountable owner, so they may not ask for passwords or cards. */
  anonymous?: boolean;
  slug?: string;
}

export type AbuseCode =
  | 'wallet_phrase'
  | 'brand_credentials'
  | 'eolian_form_credentials'
  | 'password_field'
  | 'card_field'
  | 'script_password'
  | 'brand_heading'
  | 'brand_address'
  | 'pressure_text'
  | 'external_form'
  | 'external_redirect'
  | 'external_frame'
  | 'obfuscated_script';

export interface AbuseSignal {
  code: AbuseCode;
  path?: string;
  detail: string;
  weight: number;
}

export interface AbuseReport {
  /** Publish must fail on these. */
  blockers: AbuseSignal[];
  /** Everything found, blockers included; drives the review queue. */
  signals: AbuseSignal[];
  score: number;
}

export interface AbuseFile {
  path: string;
  bytes(): Promise<Uint8Array>;
  size: number;
}

/** Review queue threshold: one weak signal alone (an external form, say) is normal. */
export const REVIEW_SCORE = 40;

// Matches the per-file publish limit, so padding a page cannot hide it from the scan.
const MAX_SCANNED_BYTES = 5 * 1024 * 1024;

// Names that are ordinary words ("apple", "amazon", "steam") are only listed in their
// unambiguous forms.
const BRANDS = [
  'paypal',
  'microsoft',
  'office 365',
  'outlook web',
  'onedrive',
  'sharepoint',
  'google',
  'gmail',
  'apple id',
  'icloud',
  'facebook',
  'instagram',
  'whatsapp',
  'telegram',
  'netflix',
  'linkedin',
  'amazon account',
  'amazon prime',
  'docusign',
  'dropbox',
  'adobe',
  'dhl',
  'fedex',
  'usps',
  'coinbase',
  'binance',
  'metamask',
  'trust wallet',
  'trezor',
  'ledger live',
  'revolut',
  'wells fargo',
  'bank of america',
  'chase bank',
  'hsbc',
  'santander',
  'raiffeisen',
  'česká spořitelna',
  'komerční banka',
  'čsob',
  'fio banka',
  'sberbank',
  'сбербанк',
];
const brandRe = new RegExp(
  `(?<![\\p{L}\\p{N}])(${BRANDS.map((b) => b.replace(/ /g, '[\\s-]+')).join('|')})(?![\\p{L}\\p{N}])`,
  'iu',
);

/** "Continue with Google" is a button, not an imitation of Google. */
const SOCIAL_BUTTON = /(?:sign|log)[\s-]*(?:in|up|on)\s+with\s+\w+|continue\s+with\s+\w+/gi;

const PRESSURE =
  /verify\s+your\s+(?:account|identity|wallet|payment)|confirm\s+your\s+(?:identity|account|password)|(?:your\s+)?account\s+(?:has\s+been\s+|is\s+|was\s+)?(?:suspended|limited|locked|restricted)|unusual\s+(?:sign[\s-]?in|login)\s+activity|validate\s+your\s+wallet|подтвердите\s+(?:ваш\s+)?(?:аккаунт|личность|пароль)/i;

const WALLET_WORDS =
  /(?:seed|recovery|secret|mnemonic|backup)[\s_-]*(?:phrase|words)|private[\s_-]*key|сид[\s-]*фраз/i;
const WALLET_ASK =
  /(?:enter|type|paste|input|import|submit)\s+(?:your\s+|the\s+)?(?:(?:12|24)[\s-]*word\s+)?(?:wallet\s+)?(?:seed|recovery|secret|mnemonic|backup)\s+(?:phrase|words)/i;

const CARD_AUTOCOMPLETE = /\bcc-(?:number|csc|exp(?:-month|-year)?)\b/i;
const CARD_NAME =
  /(?:card[\s_-]*(?:number|num|cvv|cvc)|credit[\s_-]*card|(?<![a-z])(?:cvv2?|cvc2?)(?![a-z]))/i;

const attr = (tag: string, name: string): string => {
  const m = new RegExp(`(?<![\\w-])${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i').exec(
    tag,
  );
  return m ? readable(m[1] ?? m[2] ?? m[3] ?? '') : '';
};

const fieldTags = (html: string) => html.match(/<(?:input|textarea)\b[^>]*>/gi) ?? [];

const fieldLabel = (tag: string) =>
  ['name', 'id', 'placeholder', 'aria-label', 'autocomplete'].map((a) => attr(tag, a)).join(' ');

function classifyField(tag: string): 'password' | 'card' | 'wallet' | null {
  const type = attr(tag, 'type').toLowerCase();
  if (['hidden', 'submit', 'button', 'checkbox', 'radio', 'search'].includes(type)) return null;
  const label = fieldLabel(tag);
  if (WALLET_WORDS.test(label)) return 'wallet';
  if (type === 'password' || PASSWORD_AUTOCOMPLETE.test(label) || PASSWORD_NAME.test(label)) {
    return 'password';
  }
  if (CARD_AUTOCOMPLETE.test(label) || CARD_NAME.test(label)) return 'card';
  return null;
}

/** The platform's own form endpoint, as written by form_snippet. */
const EOLIAN_FORM = /^(?:\/f\/|(?:https?:)?\/\/(?:[a-z0-9-]+\.)*eolian\.(?:app|fyi)\/f\/)/i;

const isExternal = (url: string) => /^\s*(?:https?:)?\/\//i.test(url);

const hostOf = (url: string): string => {
  try {
    return new URL(url.trim().startsWith('//') ? `https:${url.trim()}` : url.trim()).hostname;
  } catch {
    return 'an unreadable address';
  }
};

const SOCIAL_ICON = /facebook|instagram|linkedin|whatsapp|telegram|google/i;

/** Where a page says who it is: title, main headings, and the alternative text of pictures. */
const headings = (html: string) =>
  [
    ...[...html.matchAll(/<(title|h1|h2)\b[^>]*>([^<]*(?:<(?!\/\1>)[^<]*)*)<\/\1>/gi)].map((m) =>
      // Tags inside a word ("Pay<span>Pal</span>") do not split it for a reader.
      readable(
        m[2]!.replace(/<\/?(?:span|b|i|em|strong|font)\b[^>]*>/gi, '').replace(/<[^>]*>/g, ' '),
      ).slice(0, 300),
    ),
    ...(html.match(/<img\b[^>]*>/gi) ?? [])
      .map((tag) => attr(tag, 'alt').slice(0, 100))
      // "Follow us" icons sit in most footers; a bank's or a mail provider's logo does not.
      .filter((alt) => !SOCIAL_ICON.test(alt)),
  ]
    .join(' \n ')
    .replace(SOCIAL_BUTTON, ' ');

const OBFUSCATED =
  /eval\s*\(\s*(?:atob|unescape)\s*\(|document\.write\s*\(\s*(?:atob|unescape)\s*\(|String\.fromCharCode\s*\((?:\s*\d+\s*,){40,}/;
const SCRIPT_PASSWORD = /\btype\s*[:=]\s*\\?["'`]password\\?["'`]/i;
const TEXT_PATH = /\.(?:html?|m?js|svg)$/i;

/** Letters of other alphabets that look like Latin ones: "pаypal" with a Cyrillic "а". */
const LOOKALIKES: Record<string, string> = {
  а: 'a',
  в: 'b',
  е: 'e',
  ѕ: 's',
  і: 'i',
  ј: 'j',
  к: 'k',
  м: 'm',
  н: 'h',
  о: 'o',
  р: 'p',
  с: 'c',
  т: 't',
  у: 'y',
  х: 'x',
  ԁ: 'd',
  ɡ: 'g',
  ӏ: 'l',
  α: 'a',
  ο: 'o',
  ρ: 'p',
  ν: 'v',
  ι: 'i',
  κ: 'k',
  ı: 'i',
};

/** The words a reader sees: entities decoded, invisible characters gone, odd widths folded. */
const readable = (s: string): string =>
  decodeEntities(s)
    .normalize('NFKC')
    .replace(/[\u00ad\u180e\u200b-\u200f\u2060-\u2064\ufeff]/g, '');

const latinised = (s: string): string =>
  s.toLowerCase().replace(/[^\x20-\x7e]/g, (c) => LOOKALIKES[c] ?? c);

/** A brand name as written, or as it looks when other alphabets stand in for Latin letters. */
const brandIn = (s: string): string | undefined =>
  (brandRe.exec(s) ?? brandRe.exec(latinised(s)))?.[1];

const plain = (s: string) => latinised(s).normalize('NFD').replace(/\p{M}/gu, '');

/**
 * A site hosted elsewhere has no files to scan, only what it calls itself and where it says it
 * is. A known brand in either puts it in the review queue, as on a published page.
 */
export function connectedSiteSignals(name: string, address: string): AbuseSignal[] {
  const host = new URL(address).hostname;
  const labels = host.split(/[.-]/);
  const inHost =
    brandIn(host.replace(/[.-]/g, ' ')) ??
    BRANDS.find((b) => labels.includes(plain(b).replace(/ /g, '')));
  const signals: AbuseSignal[] = [];
  const inName = brandIn(name) ?? brandIn(plain(name));
  if (inName)
    signals.push({
      code: 'brand_heading',
      detail: `Connected site is named after ${inName}: ${address}`,
      weight: REVIEW_SCORE,
    });
  if (inHost)
    signals.push({
      code: 'brand_address',
      detail: `Connected address mentions ${inHost}, and nothing proves it is theirs: ${address}`,
      weight: REVIEW_SCORE,
    });
  return signals;
}

/** A text field that hides what is typed is a password field under another name. */
const MASKED_BY_CSS = /-(?:webkit|moz)-text-security\s*:\s*(?:disc|circle|square)/i;
const PASSWORD_AUTOCOMPLETE = /\b(?:current-password|new-password|one-time-code)\b/i;
const PASSWORD_NAME = /(?<![a-z])(?:password|passwd|pwd|passcode|heslo)(?![a-z])|пароль/i;

/** An iframe that fills the screen shows another site as if it were this one. */
const fullPageFrame = (markup: string): string | null => {
  for (const m of markup.matchAll(/<iframe\b[^>]*>/gi)) {
    const src = attr(m[0], 'src');
    if (!isExternal(src)) continue;
    const size = `${attr(m[0], 'style')};width:${attr(m[0], 'width')};height:${attr(m[0], 'height')}`;
    if (/width\s*:\s*100(?:%|vw)/i.test(size) && /height\s*:\s*100(?:%|d?vh)/i.test(size))
      return src;
  }
  return null;
};

const decoder = new TextDecoder('utf-8', { fatal: false });

export async function analyzeAbuse(
  files: AbuseFile[],
  ctx: AbuseContext = {},
): Promise<AbuseReport> {
  const found = new Map<string, AbuseSignal>();
  const blockers = new Map<string, AbuseSignal>();
  const add = (s: AbuseSignal, block = false) => {
    const key = `${s.code}:${s.path ?? ''}`;
    found.set(key, s);
    if (block) blockers.set(key, s);
  };

  let brandSeen: string | null = null;
  let credentialsSeen: { path: string; kind: 'password' | 'card' } | null = null;

  const scanned = files.filter((f) => TEXT_PATH.test(f.path) && f.size <= MAX_SCANNED_BYTES);

  for (const f of scanned) {
    const text = decoder.decode(await f.bytes()).replace(/<!--[\s\S]*?(?:-->|$)/g, ' ');
    const path = f.path;
    if (OBFUSCATED.test(text)) {
      add({ code: 'obfuscated_script', path, detail: 'Obfuscated script.', weight: 40 });
    }
    const scripts = /\.m?js$/i.test(path)
      ? [text]
      : (text.match(/<script\b[^>]*>[\s\S]*?<\/script>/gi) ?? []);
    if (scripts.some((code) => SCRIPT_PASSWORD.test(code))) {
      add({
        code: 'script_password',
        path,
        detail: 'A script creates a password field.',
        weight: ctx.anonymous ? 40 : 15,
      });
    }
    if (!/\.(?:html?|svg)$/i.test(path)) continue;

    const markup = text.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ');
    const kinds = new Set(fieldTags(markup).map(classifyField));
    if (MASKED_BY_CSS.test(text) && /<input\b/i.test(markup)) kinds.add('password');
    const visible = readable(markup.replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ');

    if (
      kinds.has('wallet') ||
      (WALLET_ASK.test(visible) && /<(?:input|textarea)\b/i.test(markup))
    ) {
      add(
        {
          code: 'wallet_phrase',
          path,
          detail: 'The page asks for a wallet recovery phrase or private key.',
          weight: 100,
        },
        true,
      );
    }

    for (const kind of ['password', 'card'] as const) {
      if (!kinds.has(kind)) continue;
      credentialsSeen ??= { path, kind };
      add(
        {
          code: kind === 'password' ? 'password_field' : 'card_field',
          path,
          detail: kind === 'password' ? 'Password field.' : 'Payment card field.',
          weight: ctx.anonymous ? 60 : 40,
        },
        ctx.anonymous,
      );
    }

    // Eolian's form endpoint stores and emails what it receives: never a place for secrets.
    for (const m of markup.matchAll(/<form\b[^>]*>[\s\S]*?(?:<\/form>|$)/gi)) {
      const open = /<form\b[^>]*>/i.exec(m[0])![0];
      const action = attr(open, 'action');
      const secret = fieldTags(m[0]).some((t) => classifyField(t) !== null);
      const ours = EOLIAN_FORM.test(action.trim());
      if (secret && ours) {
        add(
          {
            code: 'eolian_form_credentials',
            path,
            detail: 'A form sends passwords or card data to the Eolian form endpoint.',
            weight: 80,
          },
          true,
        );
      } else if (!ours && isExternal(action)) {
        add({
          code: 'external_form',
          path,
          detail: `A form posts to ${hostOf(action)}.`,
          weight: secret ? 40 : 10,
        });
      }
    }

    for (const m of markup.matchAll(/<meta\b[^>]*>/gi)) {
      if (attr(m[0], 'http-equiv').toLowerCase() !== 'refresh') continue;
      const to = /url\s*=\s*['"]?([^'">\s]+)/i.exec(attr(m[0], 'content'))?.[1] ?? '';
      if (isExternal(to)) {
        add({
          code: 'external_redirect',
          path,
          detail: `The page redirects to ${hostOf(to)}.`,
          weight: ctx.anonymous ? 40 : 20,
        });
      }
    }

    const framed = fullPageFrame(markup);
    if (framed) {
      add({
        code: 'external_frame',
        path,
        detail: `The page is a full-screen frame of ${hostOf(framed)}.`,
        weight: ctx.anonymous ? 40 : 20,
      });
    }

    const brand = brandIn(headings(markup));
    if (brand) {
      brandSeen ??= brand.toLowerCase();
      add({ code: 'brand_heading', path, detail: `Title or heading names ${brand}.`, weight: 15 });
    }
    if (PRESSURE.test(visible)) {
      add({ code: 'pressure_text', path, detail: 'Account-verification wording.', weight: 25 });
    }
  }

  if (brandSeen && credentialsSeen) {
    add(
      {
        code: 'brand_credentials',
        path: credentialsSeen.path,
        detail: `Imitation risk: names ${brandSeen} and asks for a ${credentialsSeen.kind}.`,
        weight: 100,
      },
      true,
    );
  }
  const addressBrand = brandIn((ctx.slug ?? '').replace(/-/g, ' '));
  if (addressBrand) {
    add({
      code: 'brand_address',
      detail: `The site address contains ${addressBrand}.`,
      // Nobody answers for an unclaimed site, so a brand in its address alone is worth a look.
      weight: ctx.anonymous ? REVIEW_SCORE : 30,
    });
  }

  // Each kind of signal counts once, so a long site is not scored higher than a short one.
  const perCode = new Map<AbuseCode, number>();
  for (const s of found.values()) {
    perCode.set(s.code, Math.max(perCode.get(s.code) ?? 0, s.weight));
  }
  const score = [...perCode.values()].reduce((a, b) => a + b, 0);
  return { blockers: [...blockers.values()], signals: [...found.values()], score };
}
