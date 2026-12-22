/**
 * The languages Slot speaks to visitors and in its emails. The dashboard stays English. To add one,
 * add it here, to emails.ts and to the word lists in public/slot/widget.js.
 * Used by both Workers, hence no web-only imports.
 */
import { languagesOf, type Core } from '@eolian/core';

export const LANGS = ['en', 'cs', 'ru'] as const;
export type Lang = (typeof LANGS)[number];

/** The first of the given tags ("cs-CZ", "ru") that we speak, else English. */
export function pickLang(...tags: unknown[]): Lang {
  for (const tag of tags) {
    if (typeof tag !== 'string') continue;
    const base = tag.slice(0, 3).toLowerCase().split('-')[0];
    const hit = LANGS.find((l) => l === base);
    if (hit) return hit;
  }
  return 'en';
}

/** The main language of the live site (site.json "lang"). */
export async function siteLang(core: Core, siteId: string): Promise<string> {
  try {
    const file = await core.readFile(siteId, 'site.json', 'live');
    return languagesOf(new TextDecoder().decode(file)).main;
  } catch {
    return 'en';
  }
}

/** What a visitor can be told when something is refused: [Czech, Russian]. */
const PROBLEMS: Record<string, [string, string]> = {
  'Sorry, that time was just taken. Pick another one.': [
    'Tento termín mezitím někdo obsadil. Vyberte prosím jiný.',
    'Это время только что заняли. Выберите другое.',
  ],
  'This calendar cannot take more requests from you right now. Confirm the email you already got, or contact the business directly.':
    [
      'Kalendář od vás teď nemůže přijmout další žádosti. Potvrďte e-mail, který už máte, nebo se ozvěte přímo provozovně.',
      'Сейчас календарь не принимает от вас новые заявки. Подтвердите письмо, которое уже получили, или свяжитесь с заведением напрямую.',
    ],
  'Online booking is full for this month. Contact the business directly.': [
    'Online rezervace jsou na tento měsíc plné. Ozvěte se přímo provozovně.',
    'Онлайн-запись на этот месяц заполнена. Свяжитесь с заведением напрямую.',
  ],
  'Enter a valid email address.': [
    'Zadejte platnou e-mailovou adresu.',
    'Введите настоящий адрес почты.',
  ],
  'The phone number can only contain digits and + ( ) - .': [
    'Telefonní číslo smí obsahovat jen číslice a + ( ) - .',
    'В номере телефона могут быть только цифры и + ( ) - .',
  ],
  'This is for members. Sign in on the site first.': [
    'Toto je jen pro členy. Nejdřív se na webu přihlaste.',
    'Это только для своих. Сначала войдите на сайте.',
  ],
  'Your name is missing.': ['Vyplňte své jméno.', 'Укажите ваше имя.'],
  'Your name is longer than 80 characters.': ['Jméno je příliš dlouhé.', 'Имя слишком длинное.'],
  'Your name must not contain links or addresses.': [
    'Jméno nesmí obsahovat odkazy ani adresy.',
    'В имени не должно быть ссылок и адресов.',
  ],
  'That service is not offered any more.': [
    'Tuto službu už nenabízíme.',
    'Эта услуга больше не предлагается.',
  ],
  'This request has expired. Please pick a time again.': [
    'Žádost vypršela. Vyberte prosím termín znovu.',
    'Заявка истекла. Выберите время заново.',
  ],
  'Choose your items again.': ['Vyberte prosím položky znovu.', 'Выберите позиции заново.'],
  'An item you chose is sold out.': [
    'Některá z vybraných položek je vyprodaná.',
    'Одна из выбранных позиций закончилась.',
  ],
  'Choose at least one item.': ['Vyberte alespoň jednu položku.', 'Выберите хотя бы одну позицию.'],
  'That is too much for one order. Contact the business.': [
    'Na jednu objednávku je toho příliš. Ozvěte se přímo provozovně.',
    'Слишком много для одного заказа. Свяжитесь с заведением.',
  ],
  'Choose how many people are coming.': ['Vyberte počet osob.', 'Выберите, сколько вас будет.'],
  'Online booking is not available here right now.': [
    'Online rezervace tu teď není dostupná.',
    'Онлайн-запись здесь сейчас недоступна.',
  ],
  'Too many requests. Please try again later.': [
    'Příliš mnoho požadavků. Zkuste to prosím později.',
    'Слишком много запросов. Попробуйте позже.',
  ],
  'The confirmation email could not be sent. Please try later or contact the business directly.': [
    'Potvrzovací e-mail se nepodařilo odeslat. Zkuste to později nebo se ozvěte přímo provozovně.',
    'Не удалось отправить письмо с подтверждением. Попробуйте позже или свяжитесь с заведением.',
  ],
  'This link is not valid any more.': [
    'Tento odkaz už neplatí.',
    'Эта ссылка больше не действует.',
  ],
  'It is too late to cancel online. Please contact the business.': [
    'Online už zrušit nelze. Ozvěte se prosím provozovně.',
    'Отменить онлайн уже поздно. Свяжитесь с заведением.',
  ],
  'It is too late to move this online. Please contact the business.': [
    'Online už přesunout nelze. Ozvěte se prosím provozovně.',
    'Перенести онлайн уже поздно. Свяжитесь с заведением.',
  ],
  'This booking was moved too often today. Contact the business.': [
    'Dnes už byl termín přesunut příliš mnohokrát. Ozvěte se provozovně.',
    'Сегодня это время переносили слишком много раз. Свяжитесь с заведением.',
  ],
};

export function problemText(message: string, lang: Lang): string {
  if (lang === 'en') return message;
  const found = PROBLEMS[message];
  if (found) return found[lang === 'cs' ? 0 : 1];
  return lang === 'cs'
    ? 'Něco se nepovedlo. Zkuste to znovu.'
    : 'Не получилось. Попробуйте ещё раз.';
}
