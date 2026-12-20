import type { BannerConfig } from './client';

/** Languages Gladnod can show the banner in. */
export const LANGS: [string, string][] = [
  ['en', 'English'],
  ['de', 'Deutsch'],
  ['fr', 'Français'],
  ['es', 'Español'],
  ['it', 'Italiano'],
  ['nl', 'Nederlands'],
  ['pl', 'Polski'],
  ['cs', 'Čeština'],
  ['pt', 'Português'],
  ['sv', 'Svenska'],
  ['da', 'Dansk'],
  ['uk', 'Українська'],
  ['ru', 'Русский'],
];

const text = (f: FormData, k: string, max: number) =>
  String(f.get(k) ?? '')
    .trim()
    .slice(0, max);
const on = (f: FormData, k: string) => f.get(k) === 'on';

/**
 * The form's answers laid over the current settings. Gladnod checks every value again, so this
 * only shapes the request: fields the form does not show (other languages' texts, custom CSS,
 * Microsoft signals, the Google ads line) are carried over untouched.
 */
export function configFromForm(f: FormData, current: BannerConfig): Partial<BannerConfig> {
  const texts = { ...current.texts };
  const en = { ...(texts.en ?? {}) };
  for (const [k, field, max] of [
    ['title', 'title', 80],
    ['body', 'body', 600],
  ] as const) {
    const v = text(f, k, max);
    if (v) en[field] = v;
    else delete en[field];
  }
  if (Object.keys(en).length) texts.en = en;
  else delete texts.en;
  return {
    ...current,
    mode: text(f, 'mode', 10) as BannerConfig['mode'],
    elsewhere: text(f, 'elsewhere', 10) as BannerConfig['elsewhere'],
    lang: text(f, 'lang', 5),
    expiryDays: Number(text(f, 'expiryDays', 4)),
    categories: {
      preferences: on(f, 'cat_preferences'),
      analytics: on(f, 'cat_analytics'),
      marketing: on(f, 'cat_marketing'),
    },
    layout: text(f, 'layout', 10) as BannerConfig['layout'],
    position: text(f, 'position', 10) as BannerConfig['position'],
    theme: text(f, 'theme', 10) as BannerConfig['theme'],
    accent: text(f, 'accent', 7),
    radius: Number(text(f, 'radius', 3)),
    texts,
    policyUrl: text(f, 'policyUrl', 300),
    block: on(f, 'block'),
    gcm: on(f, 'gcm'),
    gpc: on(f, 'gpc'),
    reopen: on(f, 'reopen'),
    icon: on(f, 'icon'),
  };
}

const THEMES = {
  light: { bg: '#ffffff', fg: '#1a1a1a', line: '#d9d9d9' },
  dark: { bg: '#16171a', fg: '#f4f4f4', line: '#3a3b40' },
  yolk: { bg: '#fff4c2', fg: '#2a2410', line: '#e2cf7a' },
} as const;

const HEX = /^#[0-9A-Fa-f]{6}$/;

/** Inline styles for the server-drawn preview. Values come from Gladnod but are checked again here. */
export function previewStyle(c: BannerConfig) {
  const t = THEMES[c.theme] ?? THEMES.light;
  const accent = HEX.test(c.accent) ? c.accent : '#1D1A5C';
  const r = Math.max(0, Math.min(28, Math.round(Number(c.radius) || 0)));
  const button = (bg: string, fg: string) =>
    `display:inline-block;padding:9px 14px;border-radius:${Math.max(0, r - 6)}px;background:${bg};color:${fg};border:1px solid ${accent};font:600 13px system-ui,sans-serif;`;
  return {
    stage: `justify-items:${c.position === 'right' ? 'end' : 'start'};${c.layout === 'modal' ? 'place-items:center;' : ''}`,
    card: `background:${t.bg};color:${t.fg};border:1px solid ${t.line};border-radius:${r}px;padding:18px;box-shadow:0 6px 24px rgba(0,0,0,.15);${c.layout === 'bar' ? 'max-width:none;' : ''}`,
    title: 'margin:0 0 6px;font:700 16px system-ui,sans-serif;',
    body: 'margin:0 0 14px;font:14px/1.45 system-ui,sans-serif;',
    buttons: 'margin:0;display:flex;flex-wrap:wrap;gap:8px;',
    primary: button(accent, '#ffffff'),
    secondary: button('transparent', t.fg),
  };
}
