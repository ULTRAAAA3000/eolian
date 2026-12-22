/**
 * What the closed part says to members and in its emails: English, Czech, Russian, like booking.
 * Used by both Workers, hence no web-only imports.
 */
import type { Lang } from '../slot/lang';

export interface Words {
  members: string;
  signIn: string;
  signInLead: string;
  email: string;
  send: string;
  sentTitle: string;
  sentLead: string;
  enterTitle: string;
  enterLead: string;
  enterButton: string;
  expired: string;
  again: string;
  notForYou: (email: string) => string;
  ended: (date: string) => string;
  ask: string;
  askLead: string;
  name: string;
  why: string;
  consent: (site: string) => string;
  askSend: string;
  askedTitle: string;
  askedLead: string;
  account: string;
  groups: string;
  until: string;
  noEnd: string;
  files: string;
  noFiles: string;
  news: string;
  newsOn: string;
  newsOff: string;
  turnOn: string;
  turnOff: string;
  signOut: string;
  remove: string;
  removeLead: string;
  removeConfirm: string;
  removed: string;
  stopTitle: string;
  stopLead: string;
  stopped: string;
  back: string;
  tooMany: string;
  madeWith: string;
  // email
  signInSubject: (site: string) => string;
  signInLine: (site: string) => string;
  askSubject: (site: string) => string;
  askLine: (site: string) => string;
  confirmButton: string;
  inviteSubject: (site: string) => string;
  inviteLine: (site: string) => string;
  newsSubject: (site: string) => string;
  newsLine: (site: string, title: string) => string;
  open: string;
  ignore: string;
  reason: (site: string) => string;
  privacy: string;
}

const EN: Words = {
  members: 'For members',
  signIn: 'Sign in',
  signInLead: 'Enter your email and we will send you a link. No password.',
  email: 'Your email',
  send: 'Send me the link',
  sentTitle: 'Check your mail',
  sentLead: 'If this address is on the list, a link is on its way. It works for 30 minutes.',
  enterTitle: 'One more click',
  enterLead: 'Press the button to sign in on this device.',
  enterButton: 'Continue',
  expired: 'This link has already been used or is too old.',
  again: 'Ask for a new one',
  notForYou: (e) => `You are signed in as ${e}, but this page is not open to you.`,
  ended: (d) => `Your access ended on ${d}.`,
  ask: 'Ask for access',
  askLead: 'Tell the owner who you are. You confirm your email first, then they decide.',
  name: 'Your name',
  why: 'A few words (optional)',
  consent: (s) =>
    `I agree that ${s} keeps my name and email to decide about access and to let me in.`,
  askSend: 'Send request',
  askedTitle: 'Request sent',
  askedLead: 'The owner has your request. You will be able to sign in once they let you in.',
  account: 'Your access',
  groups: 'Your groups',
  until: 'Access until',
  noEnd: 'no end date',
  files: 'Files for you',
  noFiles: 'No files yet.',
  news: 'Mail about new material',
  newsOn: 'On',
  newsOff: 'Off',
  turnOn: 'Turn on',
  turnOff: 'Turn off',
  signOut: 'Sign out',
  remove: 'Delete my data',
  removeLead: 'Removes your email, name and files here. You lose access.',
  removeConfirm: 'Yes, delete everything about me',
  removed: 'Your data is deleted.',
  stopTitle: 'Stop these emails?',
  stopLead: 'You keep your access.',
  stopped: 'You will not get mail about new material.',
  back: 'Back to the site',
  tooMany: 'Too many requests. Please try again later.',
  madeWith: 'Members area by',
  signInSubject: (s) => `Sign in to ${s}`,
  signInLine: (s) => `Open the closed part of ${s} on the device you asked from.`,
  askSubject: (s) => `Confirm your request to ${s}`,
  askLine: (s) => `Confirm that you asked for access to ${s}. The owner then decides.`,
  confirmButton: 'Confirm request',
  inviteSubject: (s) => `You have access on ${s}`,
  inviteLine: (s) => `${s} opened its members area to you. Sign in with this email address.`,
  newsSubject: (s) => `New on ${s}`,
  newsLine: (s, t) => `${s} added something for you: ${t}`,
  open: 'Open',
  ignore: 'If you did not ask for this, ignore this email. Nothing happens.',
  reason: (s) => `You are getting this because of the members area of ${s}.`,
  privacy: 'Privacy',
};

const CS: Words = {
  members: 'Pro členy',
  signIn: 'Přihlášení',
  signInLead: 'Napište svůj e-mail a pošleme vám odkaz. Bez hesla.',
  email: 'Váš e-mail',
  send: 'Poslat odkaz',
  sentTitle: 'Podívejte se do pošty',
  sentLead: 'Pokud je tato adresa na seznamu, odkaz je na cestě. Platí 30 minut.',
  enterTitle: 'Ještě jedno kliknutí',
  enterLead: 'Stiskněte tlačítko a budete přihlášeni na tomto zařízení.',
  enterButton: 'Pokračovat',
  expired: 'Tento odkaz už byl použit nebo je příliš starý.',
  again: 'Požádat o nový',
  notForYou: (e) => `Jste přihlášeni jako ${e}, ale tato stránka pro vás není otevřená.`,
  ended: (d) => `Váš přístup skončil ${d}.`,
  ask: 'Požádat o přístup',
  askLead: 'Napište majiteli, kdo jste. Nejdřív potvrdíte e-mail, pak rozhodne.',
  name: 'Vaše jméno',
  why: 'Pár slov (nepovinné)',
  consent: (s) =>
    `Souhlasím, aby ${s} uchoval mé jméno a e-mail pro rozhodnutí o přístupu a přihlášení.`,
  askSend: 'Odeslat žádost',
  askedTitle: 'Žádost odeslána',
  askedLead: 'Majitel vaši žádost dostal. Přihlásíte se, jakmile vás pustí dovnitř.',
  account: 'Váš přístup',
  groups: 'Vaše skupiny',
  until: 'Přístup do',
  noEnd: 'bez omezení',
  files: 'Soubory pro vás',
  noFiles: 'Zatím žádné soubory.',
  news: 'E-maily o novinkách',
  newsOn: 'Zapnuto',
  newsOff: 'Vypnuto',
  turnOn: 'Zapnout',
  turnOff: 'Vypnout',
  signOut: 'Odhlásit',
  remove: 'Smazat mé údaje',
  removeLead: 'Smaže váš e-mail, jméno i soubory. O přístup přijdete.',
  removeConfirm: 'Ano, smazat vše o mně',
  removed: 'Vaše údaje jsou smazány.',
  stopTitle: 'Zastavit tyto e-maily?',
  stopLead: 'Přístup vám zůstane.',
  stopped: 'E-maily o novinkách už posílat nebudeme.',
  back: 'Zpět na web',
  tooMany: 'Příliš mnoho žádostí. Zkuste to prosím později.',
  madeWith: 'Členskou část zajišťuje',
  signInSubject: (s) => `Přihlášení: ${s}`,
  signInLine: (s) => `Otevřete členskou část webu ${s} na zařízení, ze kterého jste žádali.`,
  askSubject: (s) => `Potvrďte žádost: ${s}`,
  askLine: (s) => `Potvrďte, že jste požádali o přístup k webu ${s}. Majitel pak rozhodne.`,
  confirmButton: 'Potvrdit žádost',
  inviteSubject: (s) => `Máte přístup: ${s}`,
  inviteLine: (s) => `${s} vám otevřel členskou část. Přihlaste se touto e-mailovou adresou.`,
  newsSubject: (s) => `Novinka: ${s}`,
  newsLine: (s, t) => `${s} pro vás přidal: ${t}`,
  open: 'Otevřít',
  ignore: 'Pokud jste o to nežádali, e-mail ignorujte. Nic se nestane.',
  reason: (s) => `E-mail dostáváte kvůli členské části webu ${s}.`,
  privacy: 'Soukromí',
};

const RU: Words = {
  members: 'Для своих',
  signIn: 'Вход',
  signInLead: 'Напишите свою почту, и мы пришлём ссылку. Без пароля.',
  email: 'Ваша почта',
  send: 'Прислать ссылку',
  sentTitle: 'Проверьте почту',
  sentLead: 'Если этот адрес есть в списке, ссылка уже в пути. Она действует 30 минут.',
  enterTitle: 'Ещё один клик',
  enterLead: 'Нажмите кнопку, чтобы войти на этом устройстве.',
  enterButton: 'Продолжить',
  expired: 'Эта ссылка уже использована или устарела.',
  again: 'Запросить новую',
  notForYou: (e) => `Вы вошли как ${e}, но эта страница вам не открыта.`,
  ended: (d) => `Ваш доступ закончился ${d}.`,
  ask: 'Попросить доступ',
  askLead: 'Напишите владельцу, кто вы. Сначала подтвердите почту, потом он решит.',
  name: 'Ваше имя',
  why: 'Пара слов (необязательно)',
  consent: (s) =>
    `Я согласен, что ${s} хранит моё имя и почту, чтобы решить о доступе и впускать меня.`,
  askSend: 'Отправить просьбу',
  askedTitle: 'Просьба отправлена',
  askedLead: 'Владелец получил вашу просьбу. Войти можно будет, когда он вас пустит.',
  account: 'Ваш доступ',
  groups: 'Ваши группы',
  until: 'Доступ до',
  noEnd: 'без срока',
  files: 'Файлы для вас',
  noFiles: 'Файлов пока нет.',
  news: 'Письма о новых материалах',
  newsOn: 'Включены',
  newsOff: 'Выключены',
  turnOn: 'Включить',
  turnOff: 'Выключить',
  signOut: 'Выйти',
  remove: 'Удалить мои данные',
  removeLead: 'Удалим вашу почту, имя и файлы здесь. Доступ пропадёт.',
  removeConfirm: 'Да, удалить всё обо мне',
  removed: 'Ваши данные удалены.',
  stopTitle: 'Отключить такие письма?',
  stopLead: 'Доступ останется.',
  stopped: 'Писем о новых материалах больше не будет.',
  back: 'Назад на сайт',
  tooMany: 'Слишком много запросов. Попробуйте позже.',
  madeWith: 'Закрытый раздел на',
  signInSubject: (s) => `Вход: ${s}`,
  signInLine: (s) => `Откройте закрытую часть сайта ${s} на том устройстве, с которого просили.`,
  askSubject: (s) => `Подтвердите просьбу: ${s}`,
  askLine: (s) => `Подтвердите, что вы просили доступ к сайту ${s}. Потом решит владелец.`,
  confirmButton: 'Подтвердить просьбу',
  inviteSubject: (s) => `Вам открыт доступ: ${s}`,
  inviteLine: (s) => `${s} открыл вам закрытый раздел. Войдите с этим адресом почты.`,
  newsSubject: (s) => `Новое: ${s}`,
  newsLine: (s, t) => `${s} добавил для вас: ${t}`,
  open: 'Открыть',
  ignore: 'Если вы об этом не просили, ничего не делайте.',
  reason: (s) => `Письмо пришло из-за закрытого раздела сайта ${s}.`,
  privacy: 'Конфиденциальность',
};

export const WORDS: Record<Lang, Words> = { en: EN, cs: CS, ru: RU };

const LOCALES: Record<Lang, string> = { en: 'en-GB', cs: 'cs-CZ', ru: 'ru-RU' };

export const day = (ms: number, lang: Lang) =>
  new Intl.DateTimeFormat(LOCALES[lang], { dateStyle: 'long', timeZone: 'UTC' }).format(ms);
