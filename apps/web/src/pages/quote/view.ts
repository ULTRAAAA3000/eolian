import type { APIRoute } from 'astro';
import { quotePage, viewBlock } from '../../lib/quote/page';
import { pickLang } from '../../lib/slot/lang';

export const prerender = false;

const TITLE = { en: 'Your quote', cs: 'Vaše nabídka', ru: 'Ваше предложение' };

export const GET: APIRoute = ({ url }) => {
  const lang = pickLang(url.searchParams.get('l'));
  return quotePage(TITLE[lang], viewBlock, lang);
};
