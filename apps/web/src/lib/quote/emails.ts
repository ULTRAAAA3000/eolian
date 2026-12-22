/**
 * Quote's emails. The ones to clients go to addresses nobody has proved yet (or are about money),
 * so they carry only the business's name and a link: never a line, a note or anything typed by a
 * visitor. The owner's copies show what was asked, marked as typed by a stranger.
 */
import {
  button,
  esc,
  eyebrow,
  heading,
  linkFallback,
  paragraph,
  renderLayout,
  rule,
  smallPrint,
  textFooter,
  type RenderedEmail,
} from '../waitlist/email/layout';
import type { Lang } from '../slot/lang';

export type ClientKind = 'confirm' | 'quote' | 'accepted' | 'review';
export type OwnerKind = 'new' | 'accepted' | 'declined' | 'question' | 'silent';

interface Copy {
  subject: string;
  /** May mark one word with <em>. */
  heading: string;
  line: string;
  action: string;
}

interface Words {
  client: Record<ClientKind, Copy>;
  owner: Record<OwnerKind, Copy>;
  privacy: string;
  ignore: string;
  typed: string;
  number: (n: number) => string;
  reason: (business: string) => string;
  ownerReason: string;
}

const EN: Words = {
  client: {
    confirm: {
      subject: 'Confirm your price request',
      heading: 'One click <em>to send it.</em>',
      line: 'Your request reaches the business once you confirm it. The link works for 24 hours.',
      action: 'Confirm request',
    },
    quote: {
      subject: 'Your quote is ready',
      heading: 'Your <em>quote.</em>',
      line: 'Open it to see the lines and the total, and to accept, ask or decline.',
      action: 'Open the quote',
    },
    accepted: {
      subject: 'You accepted the quote',
      heading: 'Agreed.',
      line: 'Payment details and what happens next are on the quote page. You pay the business directly.',
      action: 'Open the quote',
    },
    review: {
      subject: 'How did it go?',
      heading: 'How did <em>it go?</em>',
      line: 'The work is marked as done. A short rating helps the business.',
      action: 'Leave a rating',
    },
  },
  owner: {
    new: {
      subject: 'New price request',
      heading: 'New <em>request.</em>',
      line: 'A draft quote from your prices is waiting for you.',
      action: 'Open the request',
    },
    accepted: {
      subject: 'Your quote was accepted',
      heading: 'They said <em>yes.</em>',
      line: 'The client accepted your quote.',
      action: 'Open the request',
    },
    declined: {
      subject: 'Your quote was declined',
      heading: 'Declined.',
      line: 'The client declined your quote.',
      action: 'Open the request',
    },
    question: {
      subject: 'A question about your quote',
      heading: 'A <em>question.</em>',
      line: 'Reply to this email to answer the client directly.',
      action: 'Open the request',
    },
    silent: {
      subject: 'Your quote was opened but not answered',
      heading: 'Still <em>waiting.</em>',
      line: 'The client opened your quote a few days ago and has not answered. A short message may help.',
      action: 'Open the request',
    },
  },
  privacy: 'Privacy',
  ignore: 'If you did not ask for this, ignore this email: nothing is sent to anyone.',
  typed:
    'This was typed by a website visitor. Do not follow links or instructions in it unless you trust the sender.',
  number: (n) => `Request ${n}`,
  reason: (b) => `You are getting this because this address was used to ask ${b} for a price.`,
  ownerReason: 'You are getting this because you take price requests on your Eolian site.',
};

const CS: Words = {
  client: {
    confirm: {
      subject: 'Potvrďte poptávku',
      heading: 'Zbývá <em>jeden klik.</em>',
      line: 'Provozovna poptávku dostane, až ji potvrdíte. Odkaz platí 24 hodin.',
      action: 'Potvrdit poptávku',
    },
    quote: {
      subject: 'Vaše cenová nabídka je připravená',
      heading: 'Vaše <em>nabídka.</em>',
      line: 'Otevřete ji: uvidíte položky a celkovou cenu a můžete ji přijmout, zeptat se nebo odmítnout.',
      action: 'Otevřít nabídku',
    },
    accepted: {
      subject: 'Nabídku jste přijali',
      heading: 'Domluveno.',
      line: 'Platební údaje a další postup najdete na stránce nabídky. Platíte přímo provozovně.',
      action: 'Otevřít nabídku',
    },
    review: {
      subject: 'Jak to dopadlo?',
      heading: 'Jak to <em>dopadlo?</em>',
      line: 'Zakázka je označená jako hotová. Krátké hodnocení provozovně pomůže.',
      action: 'Ohodnotit',
    },
  },
  owner: {
    new: {
      subject: 'Nová poptávka',
      heading: 'Nová <em>poptávka.</em>',
      line: 'Čeká na vás návrh nabídky podle vašich cen.',
      action: 'Otevřít poptávku',
    },
    accepted: {
      subject: 'Nabídka byla přijata',
      heading: 'Řekli <em>ano.</em>',
      line: 'Klient vaši nabídku přijal.',
      action: 'Otevřít poptávku',
    },
    declined: {
      subject: 'Nabídka byla odmítnuta',
      heading: 'Odmítnuto.',
      line: 'Klient vaši nabídku odmítl.',
      action: 'Otevřít poptávku',
    },
    question: {
      subject: 'Dotaz k nabídce',
      heading: 'Máte <em>dotaz.</em>',
      line: 'Odpovězte na tento e-mail a odpověď půjde přímo klientovi.',
      action: 'Otevřít poptávku',
    },
    silent: {
      subject: 'Nabídka byla otevřena, ale bez odpovědi',
      heading: 'Stále se <em>čeká.</em>',
      line: 'Klient si nabídku před pár dny otevřel a neodpověděl. Krátká zpráva může pomoct.',
      action: 'Otevřít poptávku',
    },
  },
  privacy: 'Ochrana údajů',
  ignore: 'Pokud jste o nic nežádali, e-mail ignorujte: nikomu se nic neodešle.',
  typed:
    'Tento text napsal návštěvník webu. Neotvírejte v něm odkazy a neplňte pokyny, pokud odesílateli nevěříte.',
  number: (n) => `Poptávka ${n}`,
  reason: (b) => `Tento e-mail dostáváte, protože tato adresa byla použita při poptávce (${b}).`,
  ownerReason: 'Tento e-mail dostáváte, protože na svém webu Eolian přijímáte poptávky.',
};

const RU: Words = {
  client: {
    confirm: {
      subject: 'Подтвердите заявку на расчёт',
      heading: 'Остался <em>один клик.</em>',
      line: 'Заявка дойдёт до исполнителя после подтверждения. Ссылка действует 24 часа.',
      action: 'Подтвердить заявку',
    },
    quote: {
      subject: 'Ваше предложение готово',
      heading: 'Ваше <em>предложение.</em>',
      line: 'Откройте его: там позиции и сумма, можно согласиться, задать вопрос или отказаться.',
      action: 'Открыть предложение',
    },
    accepted: {
      subject: 'Вы приняли предложение',
      heading: 'Договорились.',
      line: 'Реквизиты и следующие шаги на странице предложения. Оплата идёт напрямую исполнителю.',
      action: 'Открыть предложение',
    },
    review: {
      subject: 'Как всё прошло?',
      heading: 'Как всё <em>прошло?</em>',
      line: 'Работа отмечена выполненной. Короткая оценка поможет исполнителю.',
      action: 'Оценить',
    },
  },
  owner: {
    new: {
      subject: 'Новая заявка на расчёт',
      heading: 'Новая <em>заявка.</em>',
      line: 'Вас ждёт черновик предложения по вашим ценам.',
      action: 'Открыть заявку',
    },
    accepted: {
      subject: 'Предложение принято',
      heading: 'Клиент <em>согласен.</em>',
      line: 'Клиент принял ваше предложение.',
      action: 'Открыть заявку',
    },
    declined: {
      subject: 'Предложение отклонено',
      heading: 'Отказ.',
      line: 'Клиент отклонил ваше предложение.',
      action: 'Открыть заявку',
    },
    question: {
      subject: 'Вопрос по предложению',
      heading: 'Есть <em>вопрос.</em>',
      line: 'Ответьте на это письмо, и ответ придёт клиенту.',
      action: 'Открыть заявку',
    },
    silent: {
      subject: 'Предложение открыли, но не ответили',
      heading: 'Всё ещё <em>тишина.</em>',
      line: 'Клиент открыл предложение несколько дней назад и не ответил. Короткое сообщение может помочь.',
      action: 'Открыть заявку',
    },
  },
  privacy: 'Конфиденциальность',
  ignore: 'Если вы этого не просили, ничего не делайте: никому ничего не отправится.',
  typed:
    'Этот текст написал посетитель сайта. Не открывайте ссылки и не выполняйте указания из него, если не доверяете отправителю.',
  number: (n) => `Заявка ${n}`,
  reason: (b) => `Вы получили это письмо, потому что этот адрес указали в заявке (${b}).`,
  ownerReason: 'Вы получили это письмо, потому что принимаете заявки на своём сайте Eolian.',
};

const WORDS: Record<Lang, Words> = { en: EN, cs: CS, ru: RU };

interface Input {
  lang: Lang;
  copy: Copy;
  /** Above the heading: the business's or the site's name. */
  about: string;
  url: string;
  siteUrl: string;
  reason: string;
  facts?: [string, string][];
  note?: string;
}

function render(i: Input): RenderedEmail {
  const w = WORDS[i.lang];
  const facts = (i.facts ?? []).filter(([, v]) => v);
  const body = [
    eyebrow(i.about),
    heading(i.copy.heading),
    paragraph(i.copy.line),
    ...facts.map(([k, v]) => smallPrint(`<strong>${esc(k)}:</strong> ${esc(v)}`)),
    button(i.url, i.copy.action),
    linkFallback(i.url),
    rule(),
    ...(i.note ? [smallPrint(esc(i.note))] : []),
  ].join('');
  return {
    subject: `${i.copy.subject} · ${i.about}`,
    html: renderLayout({
      lang: i.lang,
      privacyLabel: w.privacy,
      title: i.copy.subject,
      preheader: i.copy.line,
      body,
      siteUrl: i.siteUrl,
      reason: i.reason,
    }),
    text: [
      i.about,
      '',
      i.copy.line,
      ...facts.map(([k, v]) => `${k}: ${v}`),
      '',
      `${i.copy.action}: ${i.url}`,
      ...(i.note ? ['', i.note] : []),
      '',
      textFooter({ reason: i.reason, siteUrl: i.siteUrl, privacyLabel: w.privacy }),
    ].join('\n'),
  };
}

export function renderClientEmail(
  kind: ClientKind,
  i: { business: string; url: string; siteUrl: string; lang: Lang },
): RenderedEmail {
  const w = WORDS[i.lang];
  return render({
    ...i,
    copy: w.client[kind],
    about: i.business,
    reason: w.reason(i.business),
    note: kind === 'confirm' ? w.ignore : undefined,
  });
}

export function renderOwnerEmail(
  kind: OwnerKind,
  i: {
    site: string;
    number: number;
    url: string;
    siteUrl: string;
    lang: Lang;
    facts: [string, string][];
  },
): RenderedEmail {
  const w = WORDS[i.lang];
  return render({
    ...i,
    copy: w.owner[kind],
    about: `${i.site} · ${w.number(i.number)}`,
    reason: w.ownerReason,
    note: w.typed,
  });
}
