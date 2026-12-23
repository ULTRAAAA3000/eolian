/**
 * The requirements, as data. One entry per idea; the country layers only say where it applies and
 * on whose word. A requirement without a source and a check date does not ship.
 *
 * To re-check (quarterly): open every source, compare it with `why`, then move `verified`.
 * Change `rev` only when what the owner is asked or what is checked changes: it asks them again.
 */
import type { DraftFix, Layer, Passport, Source } from './types';
import type { PageScan } from './scan';

export interface SiteSignals {
  pages: PageScan[];
  /** Pages that could not be read. */
  unread: string[];
  forms: boolean;
  booking: boolean;
  quote: boolean;
  members: boolean;
  /** Third-party services that set cookies, by name. */
  consentServices: string[];
  cookieBanner: boolean;
  /** Business details the owner gave for legal pages (site.json "legal"). */
  legal: { name?: string; address?: string; email?: string; phone?: string };
}

export interface Context {
  site: SiteSignals;
  passport: Passport | null;
  layers: Set<Layer>;
}

export interface Outcome {
  state: 'violated' | 'ask' | 'ok';
  detail: string;
  paths?: string[];
  /** Ties an owner's answer to what was seen. */
  evidence?: string;
  draftFix?: DraftFix;
}

export interface Rule {
  id: string;
  rev: number;
  title: string;
  why: string;
  fix: string;
  sources: Source[];
  verified: string;
  /** Effective date; a future one is shown in the calendar and checked nowhere before it. */
  from?: string;
  /** Missing: applies whenever one of its layers is active. */
  applies?(c: Context): boolean;
  /** Decided by reading the pages. Without it the owner is asked, or checks by hand. */
  check?(c: Context): Outcome;
  question?: string;
  /** Cannot be seen at all: a thing to check by hand. */
  manual?: boolean;
}

const VERIFIED = '2026-12-23';

const OECD = {
  layer: 'WORLD' as const,
  label: 'OECD Recommendation on consumer protection in e-commerce',
  url: 'https://legalinstruments.oecd.org/public/doc/336/body-text.en.html',
};
const WCAG = {
  layer: 'WORLD' as const,
  label: 'WCAG 2.2 (W3C)',
  url: 'https://www.w3.org/TR/WCAG22/',
};

const sells = (c: Context) => !!c.passport?.sells.length || c.site.quote || c.site.booking;
const toPeople = (c: Context) => c.passport?.consumers ?? true;
const online = (c: Context) => c.passport?.online || c.site.quote;
const collects = (c: Context) =>
  c.site.forms ||
  c.site.booking ||
  c.site.quote ||
  c.site.members ||
  c.site.consentServices.length > 0 ||
  c.site.pages.some((p) => p.collects);

// Only tested, never captured: an unbounded "any word" in front of the @ is slow on hostile pages.
const EMAIL = /[\w+-]@[\w-]{1,63}\.\w/;
const PRIVACY =
  /privacy|gdpr|datenschutz|osobn\S{1,4}[\s_-]{1,3}[uú]daj|ochran\S{1,3}[\s_-]{1,3}(?:osobn|soukrom|s[uú]krom)|prywatno|конфиденц|конфіденц|персональн|confidentialit|privacidad|integritetspolicy|privatliv/i;
/** The policy of a service the site uses is not the policy of the site. */
const FOREIGN_POLICY =
  /^(?:https?:)?\/\/(?:[\w-]+\.)*(?:google|youtube|facebook|instagram|vimeo|spotify|twitter|x|linkedin|tiktok|cloudflare|stripe|paypal)\.com(?:[/?#]|$)/i;
const WITHDRAW_INFO =
  /withdraw(al)? (from|of)|right (of|to) (withdraw|cancel)|right of withdrawal|cancellation (right|policy|period)|cancel (your|an|the|my|any) (order|contract|booking|purchase|subscription)|return (it|them|goods|items|your order) within|odstoupit|odstoupení|widerruf|rétractation|desistim|recesso|право на отказ|відмовитися від/i;
const WITHDRAW_FUNCTION =
  /^(withdraw from (the |your |this )?contract( here)?|confirm withdrawal|odstoupit od smlouvy|vertrag widerrufen|se rétracter( du contrat)?|desistir del contrato|recedere dal contratto|отказаться от договора|відмовитися від договору)\.?$/i;

/** The labels of the withdrawal function: they do not say how long a buyer has or what is excluded. */
const FUNCTION_LABELS =
  /withdraw from (the |your |this )?contract( here)?|confirm withdrawal|odstoupit od smlouvy|vertrag widerrufen/gi;

/** The site has a withdrawal link or button. */
export const hasWithdrawal = (site: SiteSignals) =>
  site.pages.some((p) => p.links.some((l) => WITHDRAW_FUNCTION.test(l.text)));

const where = (pages: PageScan[], test: (p: PageScan) => boolean) =>
  pages.filter(test).map((p) => p.path);

const counted = (
  c: Context,
  count: (p: PageScan) => number,
  what: (n: number) => string,
  ok: string,
  draftFix?: DraftFix,
): Outcome => {
  const bad = c.site.pages.filter((p) => count(p) > 0);
  const n = bad.reduce((sum, p) => sum + count(p), 0);
  return n
    ? {
        state: 'violated',
        detail: what(n),
        paths: bad.map((p) => p.path),
        ...(draftFix ? { draftFix } : {}),
      }
    : { state: 'ok', detail: ok };
};

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export const RULES: Rule[] = [
  // ---- everyone: can people use the site ----
  {
    id: 'page-language',
    rev: 1,
    title: 'Pages say what language they are in',
    why: 'Screen readers need the language to pronounce a page correctly (WCAG 3.1.1).',
    fix: 'Add lang="..." to the <html> tag of each page.',
    sources: [WCAG],
    verified: VERIFIED,
    check: (c) =>
      counted(
        c,
        (p) => (p.lang ? 0 : 1),
        (n) => `${plural(n, 'page does', 'pages do')} not name a language.`,
        'Every page names its language.',
        'lang',
      ),
  },
  {
    id: 'page-title',
    rev: 1,
    title: 'Every page has a title',
    why: 'A title tells people and screen readers where they are (WCAG 2.4.2).',
    fix: 'Give each page a short <title> of its own.',
    sources: [WCAG],
    verified: VERIFIED,
    check: (c) =>
      counted(
        c,
        (p) => (p.title ? 0 : 1),
        (n) => `${plural(n, 'page has', 'pages have')} no title.`,
        'Every page has a title.',
      ),
  },
  {
    id: 'images-alt',
    rev: 1,
    title: 'Pictures have a text alternative',
    why: 'People who cannot see a picture hear its alt text instead (WCAG 1.1.1).',
    fix: 'Add alt text that says what the picture shows; alt="" for pure decoration.',
    sources: [WCAG],
    verified: VERIFIED,
    check: (c) =>
      counted(
        c,
        (p) => p.imagesNoAlt,
        (n) => `${plural(n, 'picture has', 'pictures have')} no alt attribute.`,
        'Every picture has an alt attribute.',
      ),
  },
  {
    id: 'form-labels',
    rev: 1,
    title: 'Form fields have labels',
    why: 'A field without a label cannot be filled in with a screen reader (WCAG 1.3.1 and 3.3.2).',
    fix: 'Put each field inside a <label>, or link one with for="id". A placeholder is not a label.',
    sources: [WCAG],
    verified: VERIFIED,
    check: (c) =>
      counted(
        c,
        (p) => p.fieldsNoLabel,
        (n) => `${plural(n, 'form field has', 'form fields have')} no label.`,
        'Every form field has a label.',
      ),
  },
  {
    id: 'control-names',
    rev: 1,
    title: 'Links and buttons have a name',
    why: 'An icon-only link or button with no name is announced as nothing (WCAG 2.4.4 and 4.1.2).',
    fix: 'Add visible text, or aria-label, to each link and button.',
    sources: [WCAG],
    verified: VERIFIED,
    check: (c) =>
      counted(
        c,
        (p) => p.unnamedControls,
        (n) => `${plural(n, 'link or button has', 'links or buttons have')} no name.`,
        'Every link and button has a name.',
      ),
  },
  {
    id: 'zoom',
    rev: 1,
    title: 'Visitors can zoom in',
    why: 'Blocking zoom stops people with low vision from reading (WCAG 1.4.4).',
    fix: 'Remove user-scalable=no and maximum-scale from the viewport tag.',
    sources: [WCAG],
    verified: VERIFIED,
    check: (c) =>
      counted(
        c,
        (p) => (p.zoomBlocked ? 1 : 0),
        (n) => `${plural(n, 'page blocks', 'pages block')} zooming.`,
        'No page blocks zooming.',
        'zoom',
      ),
  },
  {
    id: 'contrast',
    rev: 1,
    title: 'Text is readable against its background',
    why: 'WCAG 1.4.3 asks for enough contrast. Warden cannot measure it from the files.',
    fix: 'Check pale or thin text on your pages, on a phone, in daylight.',
    sources: [WCAG],
    verified: VERIFIED,
    manual: true,
  },
  {
    id: 'keyboard',
    rev: 1,
    title: 'Everything works with a keyboard',
    why: 'Some visitors cannot use a mouse or touch screen (WCAG 2.1.1).',
    fix: 'Press Tab through your main pages and forms and see that you can finish them.',
    sources: [WCAG],
    verified: VERIFIED,
    manual: true,
  },

  // ---- selling ----
  {
    id: 'seller-details',
    rev: 1,
    title: 'The site says who you are',
    why: 'Buyers must be able to see who they deal with and how to reach them.',
    fix: 'Show your business name, postal address and email on the site, for example on an imprint page.',
    sources: [
      OECD,
      {
        layer: 'EU',
        label: 'E-Commerce Directive 2000/31, Article 5',
        url: 'https://eur-lex.europa.eu/eli/dir/2000/31/2024-02-17/eng/pdf',
      },
      {
        layer: 'UK',
        label: 'Electronic Commerce Regulations 2002, regulation 6',
        url: 'https://www.legislation.gov.uk/uksi/2002/2013/regulation/6',
      },
    ],
    verified: VERIFIED,
    applies: sells,
    check: (c) => {
      const text = c.site.pages
        .map((p) => p.text)
        .join(' \n ')
        .toLowerCase();
      const link = (re: RegExp) => c.site.pages.some((p) => p.links.some((l) => re.test(l.href)));
      // Cloudflare hides addresses behind a link of its own.
      const email = link(/^mailto:|\/cdn-cgi\/l\/email-protection/i) || EMAIL.test(text);
      if (!email && !link(/^tel:/i))
        return {
          state: 'violated',
          detail: 'No email address or phone link was found on any page.',
        };
      if (!c.layers.has('EU') && !c.layers.has('UK'))
        return { state: 'ok', detail: 'A way to contact you is on the site.' };
      const { name, address } = c.site.legal;
      const shown = (v?: string) => !!v && text.includes(v.toLowerCase().replace(/\s+/g, ' '));
      return email && shown(name) && shown(address)
        ? { state: 'ok', detail: 'Your business name, address and email are on the site.' }
        : {
            state: 'ask',
            detail:
              'A contact was found. Warden cannot tell if your name, address and email are all shown.',
            evidence: `${name ?? ''}|${address ?? ''}|${email}`,
          };
    },
    question: 'Do your pages show your business name, a postal address and an email?',
  },
  {
    id: 'total-price',
    rev: 1,
    title: 'Prices are the full price',
    why: 'Fees added at the last step are unfair to buyers and banned in several places.',
    fix: 'Put every compulsory fee into the price shown, or say clearly how the total is worked out.',
    sources: [
      OECD,
      {
        layer: 'EU',
        label: 'Your Europe: unfair pricing (official guide)',
        url: 'https://europa.eu/youreurope/citizens/consumers/unfair-treatment/unfair-pricing/index_en.htm',
      },
      {
        layer: 'UK',
        label: 'Digital Markets, Competition and Consumers Act 2024, section 230',
        url: 'https://www.legislation.gov.uk/ukpga/2024/13/section/230',
      },
      {
        layer: 'US',
        label: 'California SB 478, Civil Code 1770(a)(29) (other states have similar laws)',
        url: 'https://www.oag.ca.gov/hiddenfees',
      },
    ],
    verified: VERIFIED,
    applies: (c) => sells(c) && toPeople(c),
    question: 'Does every price include all the fees a buyer has to pay?',
  },
  {
    id: 'honest-discount',
    rev: 1,
    title: 'Discounts compare with a real price',
    why: 'A crossed-out price that was never charged misleads. In the EU it must be the lowest price of the last 30 days.',
    fix: 'Cross out only a price you really charged; in the EU, the lowest one of the 30 days before.',
    sources: [
      OECD,
      {
        layer: 'EU',
        label: 'Your Europe: lowest price of the last 30 days (official guide)',
        url: 'https://europa.eu/youreurope/citizens/consumers/unfair-treatment/unfair-pricing/index_en.htm',
      },
      {
        layer: 'EU',
        label: 'Price Indication Directive 98/6, Article 6a (goods)',
        url: 'https://commission.europa.eu/law/law-topic/consumer-protection-law/unfair-commercial-practices-law/price-indication-directive_en',
      },
      {
        layer: 'US',
        label: 'FTC Guides Against Deceptive Pricing, 16 CFR 233',
        url: 'https://www.ecfr.gov/current/title-16/chapter-I/subchapter-B/part-233',
      },
    ],
    verified: VERIFIED,
    applies: toPeople,
    check: (c) => {
      const seen = c.site.pages.flatMap((p) => p.struck);
      return seen.length
        ? {
            state: 'ask',
            detail: `A discount is shown (for example "${seen[0]}").`,
            paths: where(c.site.pages, (p) => p.struck.length > 0),
            evidence: seen.join('|'),
          }
        : { state: 'ok', detail: 'No crossed-out prices or percent discounts found.' };
    },
    question:
      'Is the old price one you really charged (in the EU: the lowest of the last 30 days)?',
  },
  {
    id: 'urgency',
    rev: 1,
    title: 'No invented urgency',
    why: 'A countdown that restarts or a stock number that is not real misleads buyers.',
    fix: 'Remove the countdown or stock message, or make it reflect a real deadline and real stock.',
    sources: [
      OECD,
      {
        layer: 'EU',
        label: 'Unfair Commercial Practices Directive 2005/29, Annex I, point 7',
        url: 'https://www.legislation.gov.uk/eudr/2005/29/annex/I/adopted',
      },
      {
        layer: 'UK',
        label: 'Digital Markets, Competition and Consumers Act 2024, Schedule 20, paragraph 7',
        url: 'https://www.legislation.gov.uk/ukpga/2024/13/schedule/20',
      },
    ],
    verified: VERIFIED,
    applies: sells,
    check: (c) => {
      const seen = c.site.pages.flatMap((p) => p.urgency);
      return seen.length
        ? {
            state: 'ask',
            detail: `An urgency message was found (${seen[0]}).`,
            paths: where(c.site.pages, (p) => p.urgency.length > 0),
            evidence: seen.join('|'),
          }
        : { state: 'ok', detail: 'No countdowns or "only N left" messages found.' };
    },
    question: 'Is the deadline or stock real, and the same for every visitor?',
  },
  {
    id: 'reviews',
    rev: 1,
    title: 'Reviews and testimonials are real',
    why: 'Fake, bought or insider reviews that do not say so are banned in the EU, UK and US.',
    fix: 'Keep only real customers, say when something was given in return, and in the EU say how reviews are checked.',
    sources: [
      OECD,
      {
        layer: 'EU',
        label: 'Unfair Commercial Practices Directive 2005/29, Annex I (summary)',
        url: 'https://eur-lex.europa.eu/summary/EN/legissum:l32011',
      },
      {
        layer: 'UK',
        label: 'Digital Markets, Competition and Consumers Act 2024, Schedule 20',
        url: 'https://www.legislation.gov.uk/ukpga/2024/13/schedule/20',
      },
      {
        layer: 'US',
        label: 'FTC rule on reviews and testimonials, 16 CFR 465',
        url: 'https://www.ftc.gov/business-guidance/resources/consumer-reviews-testimonials-rule-questions-answers',
      },
    ],
    verified: VERIFIED,
    check: (c) => {
      const seen = c.site.pages.flatMap((p) => p.reviews);
      return seen.length
        ? {
            state: 'ask',
            detail: 'Reviews or testimonials were found.',
            paths: where(c.site.pages, (p) => p.reviews.length > 0),
            evidence: seen.join('|'),
          }
        : { state: 'ok', detail: 'No reviews or testimonials found.' };
    },
    question: 'Are all of them from real customers, with any reward or connection to you stated?',
  },
  {
    id: 'withdrawal-info',
    rev: 1,
    title: 'Buyers are told how to cancel',
    why: 'People who buy at a distance usually have 14 days to withdraw, and must be told.',
    fix: 'Add a page or section saying how and by when a buyer can cancel, and which orders are excluded.',
    sources: [
      {
        layer: 'EU',
        label: 'Consumer Rights Directive 2011/83 (summary)',
        url: 'https://eur-lex.europa.eu/EN/legal-content/summary/consumer-information-right-of-withdrawal-and-other-consumer-rights.html',
      },
      {
        layer: 'UK',
        label: 'Consumer Contracts Regulations 2013, regulation 29',
        url: 'https://www.legislation.gov.uk/uksi/2013/3134/regulation/29',
      },
    ],
    verified: VERIFIED,
    applies: (c) => sells(c) && toPeople(c) && !!online(c),
    check: (c) =>
      c.site.pages.some((p) => WITHDRAW_INFO.test(p.text.replace(FUNCTION_LABELS, ' ')))
        ? { state: 'ok', detail: 'Cancelling or withdrawing is mentioned on the site.' }
        : {
            state: 'violated',
            detail: 'No page mentions withdrawing from or cancelling an order.',
          },
  },
  {
    id: 'withdrawal-button',
    rev: 1,
    title: 'A "withdraw from contract" function',
    why: 'Since 19 June 2026, contracts made on a website in the EU need an online way to withdraw, in two steps, with a confirmation sent to the buyer. Some orders, such as services on a set date, are excluded.',
    fix: 'Add a clear "Withdraw from contract here" link that leads to a form with a "Confirm withdrawal" button.',
    sources: [
      {
        layer: 'EU',
        label: 'Directive (EU) 2023/2673, Article 11a',
        url: 'https://eur-lex.europa.eu/eli/dir/2023/2673',
      },
      {
        layer: 'EU',
        label: 'What the withdrawal button needs (K&L Gates overview)',
        url: 'https://www.klgates.com/New-EU-Withdrawal-Button-Requirement-Practical-Implications-and-Recommendations-for-US-and-Global-Online-Sellers-7-8-2026',
      },
    ],
    verified: VERIFIED,
    from: '2026-06-19',
    applies: (c) => sells(c) && toPeople(c) && !!online(c),
    check: (c) => {
      const found = c.site.pages.filter((p) => p.links.some((l) => WITHDRAW_FUNCTION.test(l.text)));
      return found.length
        ? {
            state: 'ask',
            detail: 'A withdrawal link or button is on the site.',
            paths: found.map((p) => p.path),
            evidence: 'present',
          }
        : {
            state: 'violated',
            detail: 'No "withdraw from contract" link or button was found.',
            draftFix: 'withdraw',
          };
    },
    question:
      'Does every buyer who uses it soon get a confirmation by email or in writing, with what they sent and the date and time?',
  },
  {
    id: 'subscriptions',
    rev: 1,
    title: 'Subscriptions are clear and easy to stop',
    why: 'Automatic renewals need the terms up front, a clear yes, and a simple way to stop.',
    fix: 'State price, period and how to cancel next to the order button, and let people cancel online.',
    sources: [
      OECD,
      {
        layer: 'EU',
        label: 'Consumer Rights Directive 2011/83 (summary)',
        url: 'https://eur-lex.europa.eu/EN/legal-content/summary/consumer-information-right-of-withdrawal-and-other-consumer-rights.html',
      },
      {
        layer: 'US',
        label: 'Restore Online Shoppers Confidence Act, 15 U.S.C. 8403',
        url: 'https://www.govinfo.gov/content/pkg/USCODE-2024-title15/html/USCODE-2024-title15-chap110-sec8403.htm',
      },
    ],
    verified: VERIFIED,
    applies: (c) => !!c.passport?.sells.includes('subscriptions'),
    question:
      'Are price, renewal and cancellation shown before buying, and can people stop online?',
  },

  // ---- data ----
  {
    id: 'privacy-notice',
    rev: 1,
    title: 'People are told what happens to their data',
    why: 'A site that collects data must say who collects it, why and for how long.',
    fix: 'Add a privacy policy and link it on the pages with forms. The legal_pages tool drafts one.',
    sources: [
      OECD,
      {
        layer: 'EU',
        label: 'GDPR, Article 13',
        url: 'https://gdpr-info.eu/art-13-gdpr/',
      },
      {
        layer: 'UK',
        label: 'UK GDPR, Article 13',
        url: 'https://www.legislation.gov.uk/eur/2016/679/article/13',
      },
      {
        layer: 'US',
        label: 'California Online Privacy Protection Act, B&P 22575',
        url: 'https://california.public.law/codes/business_and_professions_code_section_22575',
      },
    ],
    verified: VERIFIED,
    applies: collects,
    check: (c) => {
      const linked = c.site.pages.some((p) =>
        p.links.some(
          (l) => l.href && !FOREIGN_POLICY.test(l.href) && PRIVACY.test(`${l.href} ${l.text}`),
        ),
      );
      return linked
        ? { state: 'ok', detail: 'A privacy page is linked.' }
        : { state: 'violated', detail: 'The site collects data and links no privacy policy.' };
    },
  },
  {
    id: 'cookie-consent',
    rev: 1,
    title: 'Optional cookies wait for a yes',
    why: 'Cookies and similar storage that are not strictly needed need consent first. The UK has exceptions since February 2026, for example for some visitor statistics.',
    fix: 'Add a consent banner that holds them back (the Gladnod extension), or remove the embed.',
    sources: [
      {
        layer: 'EU',
        label: 'ePrivacy Directive 2002/58, Article 5(3)',
        url: 'https://eur-lex.europa.eu/eli/dir/2002/58',
      },
      {
        layer: 'EU',
        label: 'Your Europe: how to use cookies on your website (official guide)',
        url: 'https://europa.eu/youreurope/business/dealing-with-customers/data-protection/online-privacy/index_en.htm',
      },
      {
        layer: 'UK',
        label: 'Privacy and Electronic Communications Regulations 2003, regulation 6',
        url: 'https://www.legislation.gov.uk/uksi/2003/2426/regulation/6',
      },
    ],
    verified: VERIFIED,
    check: (c) =>
      c.site.consentServices.length && !c.site.cookieBanner
        ? {
            state: 'violated',
            detail: `${c.site.consentServices.join(', ')} can set cookies and there is no consent banner.`,
          }
        : { state: 'ok', detail: 'Nothing found that needs a consent banner, or one is in place.' },
  },
  {
    id: 'children',
    rev: 1,
    title: "Children's data is handled with care",
    why: "Collecting a child's data usually needs a parent's consent and extra protection.",
    fix: 'Do not collect data from children without verified parental consent; keep it to the minimum.',
    sources: [
      {
        layer: 'US',
        label: "Children's Online Privacy Protection Rule, 16 CFR 312",
        url: 'https://www.ecfr.gov/current/title-16/chapter-I/subchapter-C/part-312',
      },
      {
        layer: 'EU',
        label: 'GDPR, Article 8',
        url: 'https://gdpr-info.eu/art-8-gdpr/',
      },
      {
        layer: 'UK',
        label: 'UK GDPR, Article 8',
        url: 'https://www.legislation.gov.uk/eur/2016/679/article/8',
      },
    ],
    verified: VERIFIED,
    applies: (c) => !!c.passport?.kids && collects(c),
    question: "Do you ask a parent before collecting a child's data?",
  },

  // ---- EU extras ----
  {
    id: 'ai-content',
    rev: 1,
    title: 'Realistic AI pictures and video are marked',
    why: 'Since 2 August 2026, AI-made or AI-altered content that looks real must be disclosed in the EU.',
    fix: 'Label such content where it is shown.',
    sources: [
      {
        layer: 'EU',
        label: 'AI Act (EU) 2024/1689, Article 50 (unofficial text)',
        url: 'https://artificialintelligenceact.eu/transparency-rules-article-50/',
      },
    ],
    verified: VERIFIED,
    from: '2026-08-02',
    check: (c) =>
      c.site.pages.some((p) => p.media.length)
        ? {
            state: 'ask',
            detail: 'The site shows pictures or video.',
            evidence: [...new Set(c.site.pages.flatMap((p) => p.media))].sort().join('|'),
          }
        : { state: 'ok', detail: 'No pictures or video found.' },
    question:
      'Is every realistic AI-made or AI-altered picture or video marked (or do you use none)?',
  },
  {
    id: 'accessibility-act',
    rev: 1,
    title: 'Online shops must be accessible',
    why: 'Since 28 June 2025 the European Accessibility Act covers e-commerce. Service providers with fewer than 10 people and up to 2 million euro are exempt.',
    fix: 'Check your shop against WCAG 2.2 AA and publish an accessibility statement.',
    sources: [
      {
        layer: 'EU',
        label: 'Directive (EU) 2019/882 (summary)',
        url: 'https://eur-lex.europa.eu/EN/legal-content/summary/accessibility-of-products-and-services.html',
      },
    ],
    verified: VERIFIED,
    from: '2025-06-28',
    applies: (c) => !!c.passport && !c.passport.small && sells(c) && toPeople(c) && !!online(c),
    question: 'Have you checked your shop for accessibility and published a statement?',
  },
];

/** Rules on the way in places Warden has no layer for yet: shown in the calendar only. */
export const CALENDAR = [
  {
    date: '2027-05-13',
    place: 'India',
    title: 'Data protection rules fully apply: itemised notice and easy withdrawal of consent.',
    url: 'https://www.fisherphillips.com/en/news-insights/indias-new-data-privacy-rules-are-here',
  },
  {
    date: '2027-07-01',
    place: 'Australia',
    title: 'Ban on unfair trading practices, with rules for subscriptions and drip pricing.',
    url: 'https://mccullough.com.au/2026/07/03/unfair-trading-practices-laws-australia-2027/',
  },
];
