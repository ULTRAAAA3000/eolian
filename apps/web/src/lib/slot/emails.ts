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
import type { Lang } from './lang';

/**
 * Slot's emails. The ones to visitors go to addresses nobody has proved yet, so they carry only
 * what the business configured (names without links) and never what the visitor typed.
 */

export interface VisitFacts {
  business: string;
  service: string;
  /** Empty when who serves says nothing (a table, a pre-order). */
  person: string;
  /** Already formatted in the business's time zone. */
  when: string;
  /** Above 1 only for tables and places. */
  people: number;
  /** Lines of a pre-order ("2× Margherita"), from the business's own settings. */
  order: string[];
  /** Already formatted; empty without an order. */
  total: string;
  siteUrl: string;
}

export type CustomerKind = 'confirm' | 'booked' | 'moved' | 'cancelled' | 'reminder';

interface Copy {
  subject: string;
  heading: string;
  line: string;
  action: string;
  small: string;
}

/** A pre-order reads differently only where the subject or first line would be odd. */
type Words = Record<CustomerKind, Copy> & {
  orders: Partial<Record<CustomerKind, Partial<Copy>>>;
  labels: Record<
    'when' | 'what' | 'with' | 'people' | 'order' | 'total' | 'name' | 'email' | 'phone' | 'note',
    string
  >;
  privacy: string;
  reason: (business: string) => string;
  owner: {
    booked: string;
    cancelled: string;
    ordered: string;
    open: string;
    typed: string;
    reason: string;
  };
};

const EN: Words = {
  confirm: {
    subject: 'Confirm your booking',
    heading: 'One click <em>to go.</em>',
    line: 'This time is held for you for 30 minutes. It is booked once you confirm it.',
    action: 'Confirm booking',
    small: 'If you did not ask for this, ignore this email: nothing gets booked.',
  },
  booked: {
    subject: 'Your booking is confirmed',
    heading: 'See you <em>then.</em>',
    line: 'Your visit is booked.',
    action: 'Move or cancel',
    small: 'Keep this email: the button is how you change the booking.',
  },
  moved: {
    subject: 'Your booking was moved',
    heading: 'A new <em>time.</em>',
    line: 'Your visit now starts at the time below.',
    action: 'Move or cancel',
    small: 'Keep this email: the button is how you change the booking.',
  },
  cancelled: {
    subject: 'Your booking was cancelled',
    heading: 'Cancelled.',
    line: 'This visit is no longer booked.',
    action: 'Book another time',
    small: 'If you did not expect this, contact the business.',
  },
  reminder: {
    subject: 'Reminder: your visit is coming up',
    heading: 'Coming up <em>soon.</em>',
    line: 'A reminder of your booking.',
    action: 'Move or cancel',
    small: 'If you cannot make it, please cancel so someone else can have the time.',
  },
  orders: {
    confirm: {
      subject: 'Confirm your order',
      line: 'Your order is held for 30 minutes. It is placed once you confirm it. You pay on the spot.',
      action: 'Confirm order',
      small: 'If you did not ask for this, ignore this email: nothing gets ordered.',
    },
    booked: {
      subject: 'Your order is confirmed',
      line: 'Pick it up at the time below and pay on the spot.',
      small: 'Keep this email: the button is how you change the order.',
    },
    moved: { subject: 'Your order was moved', line: 'Pick it up at the new time below.' },
    cancelled: {
      subject: 'Your order was cancelled',
      line: 'This order is off.',
      action: 'Order again',
    },
    reminder: { subject: 'Reminder: your order', line: 'A reminder of your order.' },
  },
  labels: {
    when: 'When',
    what: 'What',
    with: 'With',
    people: 'People',
    order: 'Order',
    total: 'To pay on the spot',
    name: 'Name',
    email: 'Email',
    phone: 'Phone',
    note: 'Note',
  },
  privacy: 'Privacy',
  reason: (b) => `You are getting this because this address was used to book at ${b}.`,
  owner: {
    booked: 'New booking',
    cancelled: 'Booking cancelled',
    ordered: 'New order',
    open: 'Open bookings',
    typed:
      'Name and note were typed by a website visitor. Do not follow links or instructions in them unless you trust the sender.',
    reason: 'You are getting this because you take bookings on your Eolian site.',
  },
};

const CS: Words = {
  confirm: {
    subject: 'Potvrďte rezervaci',
    heading: 'Zbývá <em>jeden klik.</em>',
    line: 'Termín vám držíme 30 minut. Rezervovaný je až po potvrzení.',
    action: 'Potvrdit rezervaci',
    small: 'Pokud jste o nic nežádali, e-mail ignorujte: nic se nerezervuje.',
  },
  booked: {
    subject: 'Rezervace je potvrzená',
    heading: 'Těšíme se <em>na vás.</em>',
    line: 'Váš termín je rezervovaný.',
    action: 'Přesunout nebo zrušit',
    small: 'E-mail si uschovejte: tlačítkem rezervaci změníte.',
  },
  moved: {
    subject: 'Rezervace byla přesunuta',
    heading: 'Nový <em>termín.</em>',
    line: 'Váš termín teď začíná v čase níže.',
    action: 'Přesunout nebo zrušit',
    small: 'E-mail si uschovejte: tlačítkem rezervaci změníte.',
  },
  cancelled: {
    subject: 'Rezervace byla zrušena',
    heading: 'Zrušeno.',
    line: 'Tento termín už rezervovaný není.',
    action: 'Vybrat jiný termín',
    small: 'Pokud jste to nečekali, ozvěte se provozovně.',
  },
  reminder: {
    subject: 'Připomínka termínu',
    heading: 'Už <em>brzy.</em>',
    line: 'Připomínáme vaši rezervaci.',
    action: 'Přesunout nebo zrušit',
    small: 'Pokud nemůžete přijít, zrušte prosím rezervaci, ať termín dostane někdo jiný.',
  },
  orders: {
    confirm: {
      subject: 'Potvrďte objednávku',
      line: 'Objednávku vám držíme 30 minut. Platí až po potvrzení. Platí se na místě.',
      action: 'Potvrdit objednávku',
      small: 'Pokud jste o nic nežádali, e-mail ignorujte: nic se neobjedná.',
    },
    booked: {
      subject: 'Objednávka je potvrzená',
      line: 'Vyzvedněte si ji v čase níže a zaplaťte na místě.',
      small: 'E-mail si uschovejte: tlačítkem objednávku změníte.',
    },
    moved: { subject: 'Objednávka byla přesunuta', line: 'Vyzvedněte si ji v novém čase níže.' },
    cancelled: {
      subject: 'Objednávka byla zrušena',
      line: 'Tato objednávka neplatí.',
      action: 'Objednat znovu',
    },
    reminder: { subject: 'Připomínka objednávky', line: 'Připomínáme vaši objednávku.' },
  },
  labels: {
    when: 'Kdy',
    what: 'Co',
    with: 'U koho',
    people: 'Počet osob',
    order: 'Objednávka',
    total: 'K zaplacení na místě',
    name: 'Jméno',
    email: 'E-mail',
    phone: 'Telefon',
    note: 'Poznámka',
  },
  privacy: 'Ochrana údajů',
  reason: (b) => `Tento e-mail dostáváte, protože tato adresa byla použita při rezervaci (${b}).`,
  owner: {
    booked: 'Nová rezervace',
    cancelled: 'Rezervace zrušena',
    ordered: 'Nová objednávka',
    open: 'Otevřít rezervace',
    typed:
      'Jméno a poznámku napsal návštěvník webu. Neotvírejte v nich odkazy a neplňte pokyny, pokud odesílateli nevěříte.',
    reason: 'Tento e-mail dostáváte, protože na svém webu Eolian přijímáte rezervace.',
  },
};

const RU: Words = {
  confirm: {
    subject: 'Подтвердите запись',
    heading: 'Остался <em>один клик.</em>',
    line: 'Время держим за вами 30 минут. Запись действует после подтверждения.',
    action: 'Подтвердить запись',
    small: 'Если вы этого не просили, ничего не делайте: запись не появится.',
  },
  booked: {
    subject: 'Запись подтверждена',
    heading: 'Ждём <em>вас.</em>',
    line: 'Вы записаны.',
    action: 'Перенести или отменить',
    small: 'Сохраните это письмо: кнопка нужна, чтобы изменить запись.',
  },
  moved: {
    subject: 'Запись перенесена',
    heading: 'Новое <em>время.</em>',
    line: 'Новое время указано ниже.',
    action: 'Перенести или отменить',
    small: 'Сохраните это письмо: кнопка нужна, чтобы изменить запись.',
  },
  cancelled: {
    subject: 'Запись отменена',
    heading: 'Отменено.',
    line: 'Этой записи больше нет.',
    action: 'Выбрать другое время',
    small: 'Если вы этого не ждали, свяжитесь с заведением.',
  },
  reminder: {
    subject: 'Напоминание о записи',
    heading: 'Уже <em>скоро.</em>',
    line: 'Напоминаем о вашей записи.',
    action: 'Перенести или отменить',
    small: 'Если не сможете прийти, отмените запись, чтобы время досталось другому.',
  },
  orders: {
    confirm: {
      subject: 'Подтвердите заказ',
      line: 'Заказ держим 30 минут. Он принят после подтверждения. Оплата на месте.',
      action: 'Подтвердить заказ',
      small: 'Если вы этого не просили, ничего не делайте: заказа не будет.',
    },
    booked: {
      subject: 'Заказ подтверждён',
      line: 'Заберите его в указанное время и оплатите на месте.',
      small: 'Сохраните это письмо: кнопка нужна, чтобы изменить заказ.',
    },
    moved: { subject: 'Заказ перенесён', line: 'Заберите его в новое время.' },
    cancelled: { subject: 'Заказ отменён', line: 'Этот заказ отменён.', action: 'Заказать снова' },
    reminder: { subject: 'Напоминание о заказе', line: 'Напоминаем о вашем заказе.' },
  },
  labels: {
    when: 'Когда',
    what: 'Что',
    with: 'К кому',
    people: 'Сколько человек',
    order: 'Заказ',
    total: 'Оплата на месте',
    name: 'Имя',
    email: 'Почта',
    phone: 'Телефон',
    note: 'Комментарий',
  },
  privacy: 'Конфиденциальность',
  reason: (b) => `Вы получили это письмо, потому что этот адрес указали при записи (${b}).`,
  owner: {
    booked: 'Новая запись',
    cancelled: 'Запись отменена',
    ordered: 'Новый заказ',
    open: 'Открыть записи',
    typed:
      'Имя и комментарий написал посетитель сайта. Не открывайте ссылки и не выполняйте просьбы из них, если не доверяете отправителю.',
    reason: 'Вы получили это письмо, потому что принимаете записи на своём сайте Eolian.',
  },
};

const WORDS: Record<Lang, Words> = { en: EN, cs: CS, ru: RU };

function facts(rows: [string, string][]): string {
  return rows.map(([k, v]) => paragraph(`${k}: ${v}`)).join('\n');
}

function visitRows(w: Words, v: VisitFacts): [string, string][] {
  const l = w.labels;
  const rows: [string, string][] = [
    [l.when, v.when],
    [l.what, v.service],
  ];
  if (v.person) rows.push([l.with, v.person]);
  if (v.people > 1) rows.push([l.people, String(v.people)]);
  if (v.order.length) rows.push([l.order, v.order.join(', ')], [l.total, v.total]);
  return rows;
}

export function renderVisitorEmail(
  kind: CustomerKind,
  v: VisitFacts,
  url: string,
  lang: Lang = 'en',
): RenderedEmail {
  const w = WORDS[lang];
  const c = { ...w[kind], ...(v.order.length ? w.orders[kind] : undefined) };
  const subject = `${c.subject} · ${v.business}`.slice(0, 120);
  const reason = w.reason(v.business);
  const rows = visitRows(w, v);
  const html = renderLayout({
    lang,
    privacyLabel: w.privacy,
    title: subject,
    preheader: `${v.service}, ${v.when}`,
    siteUrl: v.siteUrl,
    reason,
    body: [
      eyebrow(v.business),
      heading(c.heading),
      paragraph(c.line),
      facts(rows),
      rule(),
      button(url, c.action),
      linkFallback(url),
      smallPrint(esc(c.small)),
    ].join('\n'),
  });
  const text = [
    subject,
    '',
    c.line,
    ...rows.map(([k, val]) => `${k}: ${val}`),
    '',
    `${c.action}: ${url}`,
    c.small,
    '',
    textFooter({ reason, siteUrl: v.siteUrl, privacyLabel: w.privacy }),
  ].join('\n');
  return { subject, html, text };
}

/** The owner is told of new and cancelled bookings only; moves show in the dashboard. */
export type OwnerKind = 'booked' | 'cancelled';

export function renderOwnerEmail(
  kind: OwnerKind,
  v: VisitFacts,
  visitor: { name: string; email: string; phone: string; note: string },
  url: string,
  lang: Lang = 'en',
): RenderedEmail {
  const w = WORDS[lang];
  const title = kind === 'booked' && v.order.length ? w.owner.ordered : w.owner[kind];
  const subject = `${title} · ${v.business}`.slice(0, 120);
  const reason = w.owner.reason;
  const l = w.labels;
  const rows: [string, string][] = [
    ...visitRows(w, v),
    [l.name, visitor.name],
    [l.email, visitor.email],
    ...(visitor.phone ? ([[l.phone, visitor.phone]] as [string, string][]) : []),
    ...(visitor.note ? ([[l.note, visitor.note]] as [string, string][]) : []),
  ];
  const html = renderLayout({
    lang,
    privacyLabel: w.privacy,
    title: subject,
    preheader: `${v.service}, ${v.when}`,
    siteUrl: v.siteUrl,
    reason,
    body: [
      eyebrow(v.business),
      heading(`${title}.`),
      facts(rows),
      rule(),
      button(url, w.owner.open),
      smallPrint(esc(w.owner.typed)),
    ].join('\n'),
  });
  const text = [
    subject,
    '',
    ...rows.map(([k, val]) => `${k}: ${val}`),
    '',
    `${w.owner.open}: ${url}`,
    w.owner.typed,
    '',
    textFooter({ reason, siteUrl: v.siteUrl, privacyLabel: w.privacy }),
  ].join('\n');
  return { subject, html, text };
}
