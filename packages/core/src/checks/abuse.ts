/**
 * Abuse signals in site files (phishing, credential and wallet theft). Deterministic, no network.
 *
 * Two outcomes on purpose. `block` stops a publish and is told to the agent: only patterns a
 * legitimate static page has no use for. `review` is silent (naming the trigger would teach a
 * phisher what to avoid) and only puts the site into the owner's moderation queue.
 */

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
  return m ? (m[1] ?? m[2] ?? m[3] ?? '') : '';
};

const fieldTags = (html: string) => html.match(/<(?:input|textarea)\b[^>]*>/gi) ?? [];

const fieldLabel = (tag: string) =>
  ['name', 'id', 'placeholder', 'aria-label', 'autocomplete'].map((a) => attr(tag, a)).join(' ');

function classifyField(tag: string): 'password' | 'card' | 'wallet' | null {
  const type = attr(tag, 'type').toLowerCase();
  if (['hidden', 'submit', 'button', 'checkbox', 'radio', 'search'].includes(type)) return null;
  const label = fieldLabel(tag);
  if (WALLET_WORDS.test(label)) return 'wallet';
  if (type === 'password') return 'password';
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

const headings = (html: string) =>
  [...html.matchAll(/<(title|h1|h2)\b[^>]*>([^<]*(?:<(?!\/\1>)[^<]*)*)<\/\1>/gi)]
    .map((m) => m[2]!.replace(/<[^>]*>/g, ' ').slice(0, 300))
    .join(' \n ')
    .replace(SOCIAL_BUTTON, ' ');

const OBFUSCATED =
  /eval\s*\(\s*(?:atob|unescape)\s*\(|document\.write\s*\(\s*(?:atob|unescape)\s*\(|String\.fromCharCode\s*\((?:\s*\d+\s*,){40,}/;
const SCRIPT_PASSWORD = /\btype\s*[:=]\s*\\?["'`]password\\?["'`]/i;
const TEXT_PATH = /\.(?:html?|m?js|svg)$/i;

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
    const visible = markup.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ');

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

    const brand = brandRe.exec(headings(markup))?.[1];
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
  const addressBrand = brandRe.exec((ctx.slug ?? '').replace(/-/g, ' '))?.[1];
  if (addressBrand) {
    add({
      code: 'brand_address',
      detail: `The site address contains ${addressBrand}.`,
      weight: 30,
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
