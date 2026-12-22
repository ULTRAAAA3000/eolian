/**
 * The wording of the legal pages. Fixed text, not written by a model: what a page says follows
 * from the facts and from what the site really does. These are drafts, not legal advice, and a
 * lawyer has not reviewed them. Change the wording here, not in generated sites.
 */
export type LegalLang = 'en' | 'cs';

export interface LegalText {
  titles: { privacy: string; cookies: string; imprint: string };
  home: string;
  draft: string;
  updated: string;
  add: (what: string) => string;
  fields: Record<string, string>;
  p: {
    who: string;
    whoText: (name: string, address: string, email: string) => string;
    what: string;
    visit: string;
    visitText: string;
    forms: string;
    formsText: (fields: string) => string;
    booking: string;
    bookingText: string;
    bookingMail: string;
    quote: string;
    quoteText: string;
    quoteMail: string;
    members: string;
    membersText: string;
    membersMail: string;
    recipients: string;
    eolian: string;
    mail: string;
    webhook: (host: string) => string;
    banner: string;
    service: (name: string) => string;
    transfers: string;
    transfersText: string;
    cookies: string;
    cookiesText: string;
    rights: string;
    rightsText: (email: string) => string;
    complain: (authority: string) => string;
  };
  authority: { cz: string; other: string };
  c: {
    intro: string;
    platform: string;
    banner: string;
    settings: string;
    services: string;
    noBanner: string;
    none: string;
    control: string;
    controlText: string;
  };
  privacyOf: string;
}

export const LEGAL_TEXT: Record<LegalLang, LegalText> = {
  en: {
    titles: { privacy: 'Privacy policy', cookies: 'Cookies', imprint: 'Imprint' },
    home: 'Back to the site',
    draft:
      'Draft. This text was put together by software from facts about this site. It is not legal advice. The owner should check it, ideally with a lawyer, before relying on it.',
    updated: 'Last updated',
    add: (what) => `[Add: ${what}]`,
    fields: {
      name: 'Name',
      address: 'Address',
      email: 'Email',
      phone: 'Phone',
      companyId: 'Company number',
      vatId: 'VAT number',
      register: 'Register entry',
      representative: 'Represented by',
    },
    p: {
      who: 'Who is responsible',
      whoText: (name, address, email) =>
        `The controller of your personal data is ${name}, ${address}. Contact: ${email}.`,
      what: 'What we process and why',
      visit: 'Visiting the site',
      visitText:
        'To deliver pages and protect the site, the hosting provider processes technical data such as your IP address, browser type and the page you asked for. Visits are counted without cookies, as totals per page, source, country and type of device. Your IP address is not stored for these statistics and no profile of you is built. Legal basis: our legitimate interest in running a working, secure website (GDPR art. 6(1)(f)).',
      forms: 'Forms',
      formsText: (fields) =>
        `When you send a form we receive what you type${fields ? ` (${fields})` : ''} and use it to answer you. Legal basis: steps you asked for before a contract (art. 6(1)(b)) or our legitimate interest in answering enquiries (art. 6(1)(f)). We keep messages only as long as needed to deal with them, or longer where the law requires it.`,
      booking: 'Online booking',
      bookingText:
        'When you book a visit we receive your name, email address, and the phone number and note if you add them (and what you ordered, for a pre-order), and use them to arrange the visit and to send you the confirmation and a reminder. Legal basis: the contract for the visit or steps you asked for before it (art. 6(1)(b)). Booking details are deleted 90 days after the visit, unconfirmed requests within about a day.',
      recipients: 'Who receives the data',
      bookingMail: 'Cloudflare and, as a backup, Resend, which deliver the booking emails.',
      quote: 'Price requests',
      quoteText:
        'When you ask for a price we receive your name, email address, what you type (and your phone number if you add it) and any photos you attach, and use them to prepare and discuss our offer. Legal basis: steps you asked for before a contract (art. 6(1)(b)). Unconfirmed requests are deleted within about a day, requests that led nowhere after 180 days, accepted work after a year without changes.',
      quoteMail:
        'Cloudflare and, as a backup, Resend, which deliver the emails about your request.',
      members: 'Members area',
      membersText:
        'For the closed part of this site we keep your email address, your name if given, your groups, until when you have access, when you last signed in and any files meant for you, to let you in and to tell you about new material. Signing in sets one cookie that is needed for it and lasts up to 30 days. Legal basis: the agreement about your access (art. 6(1)(b)); for access requests, your consent. You can delete your data on your member page at any time; unanswered requests are deleted after 90 days.',
      membersMail: 'Cloudflare and, as a backup, Resend, which deliver the sign-in emails.',
      eolian:
        'AKERR-SHY s.r.o., IČO 04346360 (Eolian, eolian.app), which hosts this site and stores form messages, running on Cloudflare.',
      mail: 'Resend, which delivers form messages to our email.',
      webhook: (host) => `${host}, a service we forward form messages to automatically.`,
      banner: 'Gladnod, which shows the cookie banner and keeps a record of your choice.',
      service: (name) => `${name}, whose content is loaded on this site.`,
      transfers: 'Transfers outside the EU',
      transfersText:
        'Some of these providers are based in or use servers in the United States. Such transfers rely on the EU-US Data Privacy Framework or on standard contractual clauses.',
      cookies: 'Cookies',
      cookiesText: 'What is stored in your browser is described on the cookies page.',
      rights: 'Your rights',
      rightsText: (email) =>
        `You can ask for access to your data, its correction or deletion, a restriction of processing or a copy to take elsewhere, object to processing based on legitimate interest, and withdraw a consent you gave. Write to ${email}.`,
      complain: (authority) => `You can also complain to ${authority}.`,
    },
    authority: {
      cz: 'the Czech Office for Personal Data Protection (uoou.gov.cz)',
      other: 'the data protection authority of the country where you live',
    },
    c: {
      intro: 'Cookies are small pieces of data a website stores in your browser.',
      platform: 'The platform that serves this site sets no cookies.',
      banner:
        'A cookie banner asks for your consent before optional cookies are used, and remembers your choice. You can change it at any time.',
      settings: 'Cookie settings',
      services: 'Content from these services can set cookies or read data in your browser:',
      noBanner: 'a cookie banner that asks before these load, or remove them',
      none: 'No third-party content that sets cookies was found on this site.',
      control: 'Controlling cookies yourself',
      controlText:
        'Every browser lets you see, block and delete cookies in its settings. Blocking some may break parts of a website.',
    },
    privacyOf: 'privacy policy',
  },
  cs: {
    titles: {
      privacy: 'Zásady ochrany osobních údajů',
      cookies: 'Cookies',
      imprint: 'Provozovatel',
    },
    home: 'Zpět na web',
    draft:
      'Koncept. Tento text sestavil software z údajů o tomto webu. Nejde o právní radu. Provozovatel by ho měl před použitím zkontrolovat, ideálně s právníkem.',
    updated: 'Naposledy upraveno',
    add: (what) => `[Doplňte: ${what}]`,
    fields: {
      name: 'Název',
      address: 'Sídlo',
      email: 'E-mail',
      phone: 'Telefon',
      companyId: 'IČO',
      vatId: 'DIČ',
      register: 'Zápis v rejstříku',
      representative: 'Zastoupení',
    },
    p: {
      who: 'Kdo je správcem',
      whoText: (name, address, email) =>
        `Správcem vašich osobních údajů je ${name}, ${address}. Kontakt: ${email}.`,
      what: 'Jaké údaje zpracováváme a proč',
      visit: 'Návštěva webu',
      visitText:
        'Aby se stránky zobrazily a web zůstal chráněný, zpracovává poskytovatel hostingu technické údaje, například vaši IP adresu, typ prohlížeče a požadovanou stránku. Návštěvy počítáme bez cookies, jen jako součty podle stránky, zdroje, země a typu zařízení. Vaše IP adresa se pro tyto statistiky neukládá a nevytváříme váš profil. Právní základ: náš oprávněný zájem na fungujícím a bezpečném webu (čl. 6 odst. 1 písm. f GDPR).',
      forms: 'Formuláře',
      formsText: (fields) =>
        `Když odešlete formulář, dostaneme to, co do něj napíšete${fields ? ` (${fields})` : ''}, a použijeme to k odpovědi. Právní základ: kroky před uzavřením smlouvy na vaši žádost (čl. 6 odst. 1 písm. b) nebo náš oprávněný zájem odpovídat na dotazy (písm. f). Zprávy uchováváme jen po dobu nutnou k jejich vyřízení, případně déle, pokud to vyžaduje zákon.`,
      booking: 'Online rezervace',
      bookingText:
        'Když si rezervujete návštěvu, dostaneme vaše jméno, e-mailovou adresu a případně telefon a poznámku (u objednávky i objednané položky) a použijeme je k domluvě návštěvy a k zaslání potvrzení a připomínky. Právní základ: smlouva o návštěvě nebo kroky před jejím uzavřením na vaši žádost (čl. 6 odst. 1 písm. b). Údaje o rezervaci mažeme 90 dní po návštěvě, nepotvrzené žádosti přibližně do jednoho dne.',
      recipients: 'Kdo údaje dostává',
      bookingMail: 'Cloudflare a záložně Resend, které doručují e-maily o rezervaci.',
      quote: 'Poptávky ceny',
      quoteText:
        'Když se ptáte na cenu, dostaneme vaše jméno, e-mail, to, co napíšete (a telefon, pokud ho uvedete), a přiložené fotografie a použijeme je k přípravě a projednání nabídky. Právní základ: opatření před uzavřením smlouvy na vaši žádost (čl. 6 odst. 1 písm. b). Nepotvrzené poptávky mažeme zhruba do jednoho dne, poptávky bez výsledku po 180 dnech, přijaté zakázky po roce beze změn.',
      quoteMail: 'Cloudflare a záložně Resend, které doručují e-maily o vaší poptávce.',
      members: 'Členská část',
      membersText:
        'Pro uzavřenou část webu uchováváme vaši e-mailovou adresu, případně jméno, vaše skupiny, do kdy máte přístup, kdy jste se naposledy přihlásili a soubory určené pro vás, abychom vás pustili dovnitř a upozornili na novinky. Přihlášení nastaví jeden nezbytný soubor cookie na nejvýše 30 dní. Právní základ: dohoda o vašem přístupu (čl. 6 odst. 1 písm. b); u žádostí o přístup váš souhlas. Své údaje můžete kdykoli smazat na stránce člena; nevyřízené žádosti mažeme po 90 dnech.',
      membersMail: 'Cloudflare a záložně Resend, které doručují přihlašovací e-maily.',
      eolian:
        'AKERR-SHY s.r.o., IČO 04346360 (Eolian, eolian.app), která tento web hostuje a ukládá zprávy z formulářů; běží na službách Cloudflare.',
      mail: 'Resend, který nám doručuje zprávy z formulářů e-mailem.',
      webhook: (host) => `${host}, služba, do které zprávy z formulářů automaticky předáváme.`,
      banner: 'Gladnod, který zobrazuje cookie lištu a uchovává záznam o vaší volbě.',
      service: (name) => `${name}, jehož obsah se na tomto webu načítá.`,
      transfers: 'Předávání mimo EU',
      transfersText:
        'Někteří z těchto poskytovatelů sídlí ve Spojených státech nebo tam mají servery. Předání se opírá o rámec EU-USA pro ochranu údajů nebo o standardní smluvní doložky.',
      cookies: 'Cookies',
      cookiesText: 'Co se ukládá do vašeho prohlížeče, popisuje stránka o cookies.',
      rights: 'Vaše práva',
      rightsText: (email) =>
        `Můžete požádat o přístup ke svým údajům, jejich opravu nebo výmaz, omezení zpracování či jejich přenos, vznést námitku proti zpracování z oprávněného zájmu a odvolat udělený souhlas. Napište na ${email}.`,
      complain: (authority) => `Stížnost můžete podat také u ${authority}.`,
    },
    authority: {
      cz: 'Úřadu pro ochranu osobních údajů (uoou.gov.cz)',
      other: 'dozorového úřadu v zemi, kde žijete',
    },
    c: {
      intro: 'Cookies jsou malé kousky dat, které web ukládá do vašeho prohlížeče.',
      platform: 'Platforma, která tento web zobrazuje, žádné cookies neukládá.',
      banner:
        'Před použitím volitelných cookies se cookie lišta zeptá na váš souhlas a zapamatuje si vaši volbu. Tu můžete kdykoli změnit.',
      settings: 'Nastavení cookies',
      services: 'Obsah těchto služeb může ukládat cookies nebo číst data ve vašem prohlížeči:',
      noBanner: 'cookie lištu, která se zeptá před jejich načtením, nebo je odstraňte',
      none: 'Na tomto webu nebyl nalezen žádný obsah třetích stran, který by ukládal cookies.',
      control: 'Jak cookies spravovat',
      controlText:
        'Každý prohlížeč umožňuje cookies zobrazit, blokovat a mazat v nastavení. Po zablokování některých nemusí části webu fungovat.',
    },
    privacyOf: 'zásady ochrany osobních údajů',
  },
};

export const legalLang = (lang: string): LegalLang => (/^cs\b/i.test(lang) ? 'cs' : 'en');
