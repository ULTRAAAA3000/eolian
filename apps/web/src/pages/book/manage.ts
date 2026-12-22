import type { APIRoute } from 'astro';
import { pickLang } from '../../lib/slot/lang';
import { bookPage, manageBlock } from '../../lib/slot/page';

export const prerender = false;

const TITLE = { en: 'Your booking', cs: 'Vaše rezervace', ru: 'Ваша запись' };

export const GET: APIRoute = ({ url }) => {
  const lang = pickLang(url.searchParams.get('l'));
  return bookPage(TITLE[lang], manageBlock, 200, lang);
};
