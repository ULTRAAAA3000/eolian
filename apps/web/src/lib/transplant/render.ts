import {
  CoreError,
  MAX_PAGE_CHARS,
  pageText,
  RenderBusy,
  sameSite,
  type Download,
  type Render,
} from '@eolian/core';
import type { BrowserBinding } from '../cms/screenshot';
import { readCapped } from '../import/git';

/**
 * A page as a visitor's browser shows it, through Cloudflare Browser Run. The script below runs
 * inside the foreign page, so nothing it reports is trusted: the HTML that comes back is cleaned
 * on our side (packages/core/src/transplant/html.ts) whatever happened in there.
 */

/**
 * Scrolls through the page so that lazy pictures load and fade-ins appear, then writes styles
 * that only exist in the browser (CSS-in-JS) into the document.
 */
const PREPARE = `(async () => {
  // Ours, not the site's: it must not be counted as a script left out.
  document.currentScript?.remove();
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  try {
    for (let y = 0, i = 0; i < 40 && y < document.documentElement.scrollHeight; i++) {
      y += Math.max(400, innerHeight * 0.8);
      scrollTo(0, y);
      await wait(150);
    }
    scrollTo(0, 0);
    await wait(500);
    for (const s of document.querySelectorAll('style')) {
      if (s.textContent.trim() === '' && s.sheet) {
        s.textContent = [...s.sheet.cssRules].map((r) => r.cssText).join('\\n');
      }
    }
    for (const sheet of document.adoptedStyleSheets || []) {
      const s = document.createElement('style');
      s.textContent = [...sheet.cssRules].map((r) => r.cssText).join('\\n');
      document.head.appendChild(s);
    }
  } catch (e) {}
  const m = document.createElement('meta');
  m.name = 'transplant-ready';
  m.content = location.href;
  document.head.appendChild(m);
})();`;

interface ContentAnswer {
  success?: boolean;
  result?: string;
  meta?: { finalUrl?: string; status?: number };
}

/** The answer is JSON in UTF-8, so it is longer than the page in it. */
const MAX_ANSWER_BYTES = MAX_PAGE_CHARS * 6;

export function browserRender(browser: BrowserBinding, download: Download): Render {
  return async (url) => {
    let res: Response;
    try {
      res = await browser.quickAction('content', {
        url: url.toString(),
        viewport: { width: 1280, height: 900 },
        rejectResourceTypes: ['media'],
        addScriptTag: [{ content: PREPARE }],
        waitForSelector: { selector: 'meta[name="transplant-ready"]', timeout: 15_000 },
        gotoOptions: { waitUntil: 'networkidle2', timeout: 25_000 },
        bestAttempt: true,
      });
    } catch {
      throw new RenderBusy('The browser did not answer.');
    }
    if (res.status === 429 || res.status >= 500) {
      await res.body?.cancel();
      throw new RenderBusy('The browser is busy.', res.status === 429);
    }
    if (!res.ok) {
      await res.body?.cancel();
      throw new CoreError('invalid', 'The browser could not open it.');
    }
    let text: string;
    try {
      text = new TextDecoder().decode(await readCapped(res.body, MAX_ANSWER_BYTES));
    } catch (e) {
      if (e instanceof CoreError) throw new CoreError('limit', 'This page is too large.');
      throw e;
    }
    let answer: ContentAnswer = { result: text };
    if (/json/i.test(res.headers.get('content-type') ?? '')) {
      answer = JSON.parse(text) as ContentAnswer;
      if (answer.success === false || typeof answer.result !== 'string')
        throw new CoreError('invalid', 'The browser could not open it.');
    }
    const html = answer.result!;
    const reported = /<meta name="transplant-ready" content="([^"]*)"/i.exec(html)?.[1];
    if (reported === undefined) {
      // Our script did not run: a strict content security policy, or a page that never settled.
      // Then nobody can say whose page the browser is showing, because a script may have moved it
      // on to another site. The plain source has an address that is certain.
      const plain = await download(url, 2 * 1024 * 1024);
      if (plain.status === 200 && !/html/i.test(plain.contentType))
        throw new CoreError('invalid', 'It is not a web page.');
      return { html: pageText(plain), finalUrl: plain.url, status: plain.status };
    }
    // Where the browser ended up, by the page's account and by Cloudflare's: either one leaving
    // the site is enough to refuse (engine.ts).
    const shown = new URL(reported.replace(/&amp;/g, '&'), url);
    const served = new URL(answer.meta?.finalUrl ?? shown, url);
    return {
      html,
      finalUrl: sameSite(served, url) ? shown : served,
      status: answer.meta?.status ?? 200,
    };
  };
}
