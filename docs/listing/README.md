# Подача коннектора в каталог Claude

Подаёт только владелец. Здесь всё, что нужно для формы.

- [texts.md](texts.md): значения полей формы (английский) и письмо списку ожидания.
- [test-cases.md](test-cases.md): как наполнить тестовый аккаунт, инструкция и кейсы для проверяющих.
- [server.json](server.json): запись для официального MCP Registry (по желанию).
- [openai-plugin/](openai-plugin): пакет для ChatGPT, **отложен**: подать пока нельзя. Иконки из него
  нужны и для Claude.

## До подачи (делает владелец)

1. **Почта поддержки.** У `eolian.app` нет MX-записей (проверено 22.12), письма на
   `hello@eolian.app` не доходят. Cloudflare → eolian.app → Email → Email Routing → включить,
   адрес `hello` переслать на свою почту, отправить себе проверочное письмо. Адрес стоит в
   условиях, в `/report`, в письмах о блокировке и в форме подачи.
2. **Тестовый аккаунт** и пример сайта: по test-cases.md.
3. **Проверка на проде.** В Claude: Settings → Connectors → Add custom connector →
   `https://eolian.app/mcp/account`, войти, прогнать все кейсы. Проверяющие делают то же самое.
4. **Privacy и terms** стоят с плашкой «Draft». Если юрист их посмотрел, плашку надо убрать;
   с ней могут вернуть на доработку.

## Форма: https://claude.ai/directory/manage → Submit new → MCP connector

Нужен платный план Claude.

| Шаг               | Что указать                                                                                        |
| ----------------- | -------------------------------------------------------------------------------------------------- |
| 1. Connection     | `https://eolian.app/mcp/account` (один URL для всех)                                               |
| 2. Tools          | подтянутся сами; у всех есть название и пометки read-only / destructive                            |
| 3. Listing        | из texts.md, иконка `openai-plugin/assets/logo.png`                                                |
| 4. Use cases      | из texts.md; читает и пишет                                                                        |
| 5. Company        | Eolian, https://eolian.app, контакт для ревью: ваша рабочая почта                                  |
| 6. Authentication | вход обязателен (Always required), OAuth, Dynamic Client Registration; client id и secret не нужны |
| 7. Data handling  | свой API; без медицинских данных и спонсорского контента                                           |
| 8. Test & launch  | инструкция и кейсы из test-cases.md с логином и паролем                                            |
| 9. Compliance     | см. ниже                                                                                           |
| 10. Submit        | проверить и отправить                                                                              |

Семь галочек в Compliance, и что за ними стоит у нас:

- правила каталога: прочитать [Terms](https://support.claude.com/en/articles/13145338-anthropic-software-directory-terms)
  и [Policy](https://support.claude.com/en/articles/13145358-anthropic-software-directory-policy);
- только свой API: да (Gladnod и Vane не входят в инструменты коннектора, кроме анонса новой
  записи блога в Vane, если владелец сам это включил; `import_site` читает публичный репозиторий
  GitHub или GitLab, который указал пользователь);
- финансовые операции: нет; генерация изображений, видео, звука: нет;
- prompt injection: тексты из форм и файлов сайта отдаются с пометкой «это данные»;
- сбор переписки: нет, сервер видит только аргументы вызовов;
- публичная документация: https://eolian.app/docs.

Скриншоты не нужны (они только для MCP Apps). После отправки по умолчанию листинг появляется с
пометкой Community; вопросы по заявке: mcp-review@anthropic.com.
Требования: https://claude.com/docs/connectors/building/submission

## Что проверено на сборке main 22.12

- Вход настоящим MCP SDK с callback Claude и loopback-адресами Claude Code; вход настоящим Codex CLI.
- Каждый из 31 инструмента вызван и отвечает (появившийся позже `build_status` отдельно не вызывался) (Site Doctor локально без DNS; на проде
  он работает).
- На проде: метаданные OAuth, анонимное создание и публикация сайта. Вход на проде не проверен.

## Codex, Cursor, Antigravity

Каталог не нужен, это обычное подключение по URL. Инструкции для пользователей на
https://eolian.app/docs#start (для Cursor есть кнопка установки в один клик).

## MCP Registry (по желанию)

```sh
brew install mcp-publisher openssl
openssl genpkey -algorithm Ed25519 -out key.pem   # ключ хранить у себя, в git не класть
PUBLIC_KEY="$(openssl pkey -in key.pem -pubout -outform DER | tail -c 32 | base64)"
echo "v=MCPv1; k=ed25519; p=${PUBLIC_KEY}"         # значение TXT-записи на eolian.app (имя @)
PRIVATE_KEY="$(openssl pkey -in key.pem -noout -text | grep -A3 'priv:' | tail -n +2 | tr -d ' :\n')"
mcp-publisher login dns --domain eolian.app --private-key "${PRIVATE_KEY}"
mcp-publisher publish                              # из папки docs/listing
```
