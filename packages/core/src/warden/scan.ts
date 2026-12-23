/** What can be read off a site's pages without running them. Deterministic, no network. */
import { visibleWords } from '../canon/checks';
import { attrOf, decodeEntities, isElement, parseHtml, type Element, type Node } from '../html';

export interface PageScan {
  path: string;
  lang: string;
  title: string;
  zoomBlocked: boolean;
  images: number;
  imagesNoAlt: number;
  fieldsNoLabel: number;
  unnamedControls: number;
  /** Visible words of the body. */
  text: string;
  links: { href: string; text: string }[];
  struck: string[];
  urgency: string[];
  reviews: string[];
  /** A form or field that takes something personal; a search box does not count. */
  collects: boolean;
  /** What the page shows as pictures and video, to notice when it changes. */
  media: string[];
}

const SKIPPED_INPUT = new Set(['hidden', 'submit', 'button', 'reset', 'image']);

const COUNTDOWN =
  /\b(?:only|just)\s+\d+\s+(?:left|remaining|spots?|seats?)\b|\b\d+\s+(?:left in stock|people (?:are )?(?:viewing|looking))\b|\b(?:offer|sale|deal|price)\s+ends?\s+(?:in|soon|today|tonight)\b|\bhurry\b|осталось\s+\d+|zbývá\s+\d+|nur noch\s+\d+/i;
const DISCOUNT =
  /(?<!\d\s?)[-−–]\s?\d{1,2}\s?%|\b\d{1,2}\s?%\s?(?:off|sleva|rabatt|скидк|знижк)|(?:sleva|rabatt|скидка|знижка)\s+\d{1,2}\s?%/i;
const REVIEW_HEADING =
  /^(?:testimonials?|reviews?|what (?:our )?(?:clients|customers|people) (?:say|think)|отзывы|відгуки|recenze|reference|bewertungen|avis)(?![\p{L}\p{N}])/iu;

/** Not "preview" or "reviewer": whole words of a class or id. */
const REVIEW_CLASS = /(?:^|[\s_-])(?:testimonials?|reviews?)(?![a-z])/i;

/** Browsers stop nesting at about this depth too; a deeper page is not read. */
const MAX_DEPTH = 500;
const NAME_NODES = 2000;
const NAME_CHARS = 400;

const hidden = (el: Element) =>
  attrOf(el, 'hidden') !== undefined ||
  attrOf(el, 'aria-hidden') === 'true' ||
  el.name === 'template';

/** The words inside an element, images counted by their alt and svgs by their title. */
function nameOf(src: string, el: Element): string {
  let out = '';
  // Bounded: a hostile page can nest thousands of buttons in each other.
  let left = NAME_NODES;
  const visit = (node: Node) => {
    if (--left < 0 || out.length > NAME_CHARS) return;
    if (!isElement(node)) {
      out += src.slice(node.start, Math.min(node.end, node.start + 4000)).replace(/\s+/g, ' ');
      return;
    }
    if (node.name === 'script' || node.name === 'style' || hidden(node)) return;
    if (node.name === 'img') out += ` ${attrOf(node, 'alt') ?? ''} `;
    out += ` ${attrOf(node, 'aria-label') ?? ''} `;
    node.children.forEach(visit);
  };
  el.children.forEach(visit);
  return decodeEntities(out).replace(/\s+/g, ' ').trim();
}

const labelled = (el: Element) =>
  !!(attrOf(el, 'aria-label') || attrOf(el, 'aria-labelledby') || attrOf(el, 'title'))?.trim();

export function scanPage(path: string, html: string): PageScan {
  const root = parseHtml(html);
  const out: PageScan = {
    path,
    lang: '',
    title: '',
    zoomBlocked: false,
    images: 0,
    imagesNoAlt: 0,
    fieldsNoLabel: 0,
    unnamedControls: 0,
    text: '',
    links: [],
    struck: [],
    urgency: [],
    reviews: [],
    collects: false,
    media: [],
  };
  const labelFor = new Set<string>();
  const fields: { el: Element; inLabel: boolean }[] = [];
  const visit = (el: Element, inLabel: boolean, unseen: boolean, depth: number) => {
    if (depth > MAX_DEPTH) throw new RangeError('The page is nested too deeply.');
    for (const c of el.children) {
      if (!isElement(c)) continue;
      const skip = unseen || hidden(c);
      const type = (attrOf(c, 'type') ?? '').toLowerCase();
      if (c.name === 'html') out.lang = attrOf(c, 'lang')?.trim() ?? '';
      if (c.name === 'title' && !out.title) out.title = nameOf(html, c);
      if (c.name === 'meta' && attrOf(c, 'name')?.toLowerCase() === 'viewport') {
        const content = (attrOf(c, 'content') ?? '').toLowerCase().replace(/\s+/g, '');
        const max = /maximum-scale=([\d.]+)/.exec(content);
        if (/user-scalable=(no|0)/.test(content) || (max && Number(max[1]) < 2))
          out.zoomBlocked = true;
      }
      if (c.name === 'label') {
        const id = attrOf(c, 'for');
        if (id) labelFor.add(id);
      }
      if (
        !skip &&
        ((c.name === 'form' && (attrOf(c, 'method') ?? '').toLowerCase() === 'post') ||
          c.name === 'textarea' ||
          (c.name === 'input' && /^(?:email|tel|password|file)$/.test(type)))
      )
        out.collects = true;
      const cls = `${attrOf(c, 'class') ?? ''} ${attrOf(c, 'id') ?? ''}`;
      if (!skip) {
        if (c.name === 'img') {
          out.images++;
          const role = attrOf(c, 'role');
          if (attrOf(c, 'alt') === undefined && role !== 'presentation' && role !== 'none')
            out.imagesNoAlt++;
        }
        if (c.name === 'video' || c.name === 'audio' || c.name === 'img') {
          const src = attrOf(c, 'src') ?? '';
          out.media.push(`${src.length}:${src.slice(0, 200)}`);
        }
        if (
          (c.name === 'input' && !SKIPPED_INPUT.has(type)) ||
          c.name === 'select' ||
          c.name === 'textarea'
        ) {
          // Honeypots and other control fields are not for people.
          if (!(attrOf(c, 'name') ?? '').startsWith('_') && attrOf(c, 'tabindex') !== '-1')
            fields.push({ el: c, inLabel });
        }
        if (c.name === 'input' && type === 'image' && !attrOf(c, 'alt') && !labelled(c))
          out.unnamedControls++;
        if (c.name === 'input' && (type === 'submit' || type === 'button'))
          out.links.push({ href: '', text: decodeEntities(attrOf(c, 'value') ?? '').trim() });
        if (c.name === 'input' && type === 'button' && !attrOf(c, 'value') && !labelled(c))
          out.unnamedControls++;
        if (c.name === 'a' || c.name === 'button') {
          const href = attrOf(c, 'href') ?? '';
          const name = nameOf(html, c);
          if (c.name === 'a' && href) out.links.push({ href, text: name });
          if (c.name === 'button') out.links.push({ href: '', text: name });
          if (!name && !labelled(c) && (c.name === 'button' || href)) out.unnamedControls++;
        }
        if (c.name === 'del' || c.name === 's' || c.name === 'strike') {
          const t = nameOf(html, c);
          if (/\d/.test(t)) out.struck.push(t.slice(0, 60));
        }
        if (/countdown|count-down/i.test(cls) || attrOf(c, 'data-countdown') !== undefined)
          out.urgency.push('countdown timer');
        // The words too, so an answer about some reviews does not cover others put in their place.
        if (REVIEW_CLASS.test(cls) || attrOf(c, 'itemprop') === 'review')
          out.reviews.push(nameOf(html, c));
        if (/^h[1-4]$/.test(c.name)) {
          const t = nameOf(html, c);
          if (REVIEW_HEADING.test(t)) out.reviews.push(t.slice(0, 60));
        }
      }
      if (c.name !== 'script' && c.name !== 'style' && c.name !== 'svg')
        visit(c, inLabel || c.name === 'label', skip, depth + 1);
    }
  };
  visit(root, false, false, 0);
  out.text = visibleWords(html, true).replace(/\s+/g, ' ');
  for (const f of fields) {
    const id = attrOf(f.el, 'id');
    if (!f.inLabel && !labelled(f.el) && !(id && labelFor.has(id))) out.fieldsNoLabel++;
  }
  const urgent = COUNTDOWN.exec(out.text);
  if (urgent) out.urgency.push(urgent[0]);
  const discount = DISCOUNT.exec(out.text);
  if (discount) out.struck.push(discount[0]);
  return out;
}
