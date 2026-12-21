import type { Item } from '../collections';
import { str, titleOf, type SiteInfo } from './info';
import { absoluteUrl } from './markdown';

type Json = Record<string, unknown>;

/** schema.org types of LocalBusiness we accept as `business.type` in site.json. */
const BUSINESS_TYPES = new Set(
  'Organization LocalBusiness Restaurant CafeOrCoffeeShop Bakery BarOrPub Store HairSalon BeautySalon DaySpa Dentist MedicalClinic ProfessionalService LegalService AccountingService RealEstateAgent AutoRepair Hotel LodgingBusiness ExerciseGym EducationalOrganization NGO Person'.split(
    ' ',
  ),
);

const compact = (o: Json): Json =>
  Object.fromEntries(
    Object.entries(o).filter(([, v]) => v !== '' && v !== undefined && v !== null),
  );

/** Who the site belongs to, plus the site itself. Used on the home page. */
export function siteGraph(info: SiteInfo, description: string, url: string): Json[] {
  const b = info.business ?? {};
  const wanted = str(b.type, 60);
  const type = BUSINESS_TYPES.has(wanted)
    ? wanted
    : info.business
      ? 'LocalBusiness'
      : 'Organization';
  const address =
    typeof b.address === 'object' && b.address !== null && !Array.isArray(b.address)
      ? compact({
          '@type': 'PostalAddress',
          streetAddress: str((b.address as Json).street),
          addressLocality: str((b.address as Json).city),
          addressRegion: str((b.address as Json).region),
          postalCode: str((b.address as Json).postalCode),
          addressCountry: str((b.address as Json).country),
        })
      : str(b.address);
  const list = (v: unknown) =>
    Array.isArray(v)
      ? v
          .map((x) => str(x))
          .filter(Boolean)
          .slice(0, 20)
      : undefined;
  const image = str(b.image ?? b.logo);
  const org = compact({
    '@type': type,
    '@id': `${url}#organization`,
    name: info.name,
    description,
    url,
    telephone: str(b.telephone ?? b.phone, 60),
    email: str(b.email, 200),
    address: typeof address === 'string' || Object.keys(address).length > 1 ? address : '',
    openingHours: list(b.openingHours) ?? str(b.openingHours),
    priceRange: str(b.priceRange, 40),
    image: image ? absoluteUrl(image, url) : '',
    sameAs: list(b.sameAs),
  });
  const site = compact({
    '@type': 'WebSite',
    '@id': `${url}#website`,
    name: info.name,
    url,
    inLanguage: info.lang,
    publisher: { '@id': `${url}#organization` },
  });
  return [org, site];
}

export type CollectionKind = 'faq' | 'product' | 'menu' | 'service' | 'article' | 'event';

/** Only names with an unambiguous meaning get markup; anything else is left alone. */
export function kindOf(name: string): CollectionKind | null {
  if (/^(faqs?|questions)$/.test(name)) return 'faq';
  if (/^(products?|catalog|shop)$/.test(name)) return 'product';
  if (/^(menu|dishes|drinks)$/.test(name)) return 'menu';
  if (/^services?$/.test(name)) return 'service';
  if (/^(posts?|articles?|blog|news)$/.test(name)) return 'article';
  if (/^events?$/.test(name)) return 'event';
  return null;
}

/** ISO 4217 code and a plain number, or nothing: a wrong price is worse than none. */
function offer(item: Item, currency: string): Json | undefined {
  const price = typeof item.price === 'number' ? item.price : Number(str(item.price, 20) || NaN);
  const code = str(item.currency, 3).toUpperCase() || currency;
  if (!Number.isFinite(price) || price < 0 || !/^[A-Z]{3}$/.test(code)) return undefined;
  return { '@type': 'Offer', price, priceCurrency: code };
}

export function collectionGraph(
  kind: CollectionKind,
  items: Item[],
  info: SiteInfo,
  url: string,
): Json | null {
  const some = items.slice(0, 50);
  const description = (i: Item) => str(i.description ?? i.summary ?? i.excerpt);
  const image = (i: Item) => {
    const src = str(i.image ?? i.photo);
    return src ? absoluteUrl(src, url) : '';
  };
  if (kind === 'faq') {
    const questions = some
      .map((i) => ({ q: titleOf(i), a: str(i.answer ?? i.a ?? i.text, 2000) }))
      .filter((x) => x.q && x.a)
      .map((x) => ({
        '@type': 'Question',
        name: x.q,
        acceptedAnswer: { '@type': 'Answer', text: x.a },
      }));
    return questions.length ? { '@type': 'FAQPage', mainEntity: questions } : null;
  }
  const entries = some
    .filter((i) => titleOf(i))
    .map((i) => {
      const base = { name: titleOf(i), description: description(i), image: image(i) };
      if (kind === 'article') {
        return compact({
          '@type': 'Article',
          headline: titleOf(i),
          description: description(i),
          image: image(i),
          datePublished: /^\d{4}-\d{2}-\d{2}/.test(str(i.date, 40)) ? str(i.date, 40) : '',
        });
      }
      if (kind === 'event') {
        const startDate = str(i.startDate ?? i.date, 40);
        return /^\d{4}-\d{2}-\d{2}/.test(startDate)
          ? compact({ '@type': 'Event', ...base, startDate, location: str(i.location) })
          : null;
      }
      const type = kind === 'menu' ? 'MenuItem' : kind === 'service' ? 'Service' : 'Product';
      return compact({ '@type': type, ...base, offers: offer(i, info.currency) });
    })
    .filter((x): x is Json => x !== null);
  if (!entries.length) return null;
  return {
    '@type': 'ItemList',
    itemListElement: entries.map((item, n) => ({ '@type': 'ListItem', position: n + 1, item })),
  };
}

/** A script tag that item text cannot break out of. */
export function jsonLdScript(graph: Json[]): string {
  const body = JSON.stringify({ '@context': 'https://schema.org', '@graph': graph })
    .replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
  return `<script type="application/ld+json">${body}</script>`;
}

/** Places the markup at the end of <head>; pages without one are left as they are. */
export function injectJsonLd(html: string, script: string): string {
  const at = html.search(/<\/head\s*>/i);
  return at === -1 ? html : html.slice(0, at) + script + html.slice(at);
}
