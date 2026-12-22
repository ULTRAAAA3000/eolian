/** What a visitor can be told when something is refused: English is the key, [Czech, Russian]. */
import type { Lang } from '../slot/lang';

const PROBLEMS: Record<string, [string, string]> = {
  'Enter a valid email address.': [
    'Zadejte platnou e-mailovou adresu.',
    'Введите настоящий адрес почты.',
  ],
  'Your name is missing.': ['Vyplňte své jméno.', 'Укажите ваше имя.'],
  'Your name must not contain links or addresses.': [
    'Jméno nesmí obsahovat odkazy ani adresy.',
    'В имени не должно быть ссылок и адресов.',
  ],
  'Choose what needs doing.': ['Vyberte, co potřebujete.', 'Выберите, что нужно сделать.'],
  'Write your message first.': ['Nejdřív napište zprávu.', 'Сначала напишите сообщение.'],
  'No more requests can be taken here right now. Please contact the business.': [
    'Další poptávky teď nelze přijmout. Ozvěte se přímo provozovně.',
    'Сейчас новые заявки не принимаются. Свяжитесь с исполнителем напрямую.',
  ],
  'Too many requests. Please try again later.': [
    'Příliš mnoho pokusů. Zkuste to později.',
    'Слишком много попыток. Попробуйте позже.',
  ],
  'Price requests are not available here right now.': [
    'Poptávky tu teď nejsou dostupné.',
    'Заявки здесь сейчас не принимаются.',
  ],
  'The confirmation email could not be sent. Please try later or contact the business directly.': [
    'Potvrzovací e-mail se nepodařilo odeslat. Zkuste to později nebo se ozvěte provozovně.',
    'Не удалось отправить письмо для подтверждения. Попробуйте позже или свяжитесь напрямую.',
  ],
  'This link is not valid any more.': [
    'Tento odkaz už neplatí.',
    'Эта ссылка больше не действует.',
  ],
  'This quote has changed or is no longer open. Please read it again.': [
    'Nabídka se změnila nebo už neplatí. Přečtěte si ji znovu.',
    'Предложение изменилось или уже закрыто. Прочитайте его ещё раз.',
  ],
};

export function problemText(message: string, lang: Lang): string {
  const hit = PROBLEMS[message];
  if (lang === 'en' || !hit) return message;
  return hit[lang === 'cs' ? 0 : 1];
}
