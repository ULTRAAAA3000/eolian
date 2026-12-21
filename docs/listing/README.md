# Листинг в каталогах

Подаёт только владелец. Здесь лежит всё, что можно подготовить заранее.

- [texts.md](texts.md): тексты для форм (английский) и черновик письма списку ожидания.
- [test-cases.md](test-cases.md): инструкция для проверяющих и тест-кейсы.
- [server.json](server.json): запись для официального MCP Registry.
- [openai-plugin/](openai-plugin): пакет для ChatGPT (манифест, MCP, skill, иконки).

## Сначала (один раз, до любой подачи)

1. Дождаться, пока модерация и этот релиз окажутся на eolian.app.
2. Убедиться, что `hello@eolian.app` принимает письма (Cloudflare Email Routing, см. SETUP):
   этот адрес стоит в условиях, в `/report` и в формах подачи.
3. Создать тестовый аккаунт на https://eolian.app/signup (email и пароль), подтвердить письмо,
   из Claude создать под ним сайт-пример пекарни и опубликовать 2–3 версии.
4. Добавить `https://eolian.app/mcp/account` в Claude как custom connector, пройти вход и прогнать
   все кейсы из test-cases.md. На проде OAuth-вход с настоящим клиентом ещё никем не проверен.
5. Дать прочитать privacy и terms человеку, который в этом разбирается: на них стоит плашка
   «Draft», проверяющие могут к ней придраться.

## 1. Claude Connectors Directory

Нужен платный план Claude. https://claude.ai/directory/manage → Submit new → MCP connector.

- Connection: `https://eolian.app/mcp/account`
- Listing, Use cases, Data handling: из texts.md
- Authentication: вход обязателен, OAuth с динамической регистрацией (свой client id не нужен)
- Test & launch: из test-cases.md
- Скриншоты не нужны (они только для MCP Apps)

Требования: https://claude.com/docs/connectors/building/submission

## 2. Официальный MCP Registry

Делается с компьютера, занимает несколько минут. Реестр пока в статусе preview.

```sh
brew install mcp-publisher
openssl genpkey -algorithm Ed25519 -out key.pem   # ключ хранить у себя, в git не класть
PUBLIC_KEY="$(openssl pkey -in key.pem -pubout -outform DER | tail -c 32 | base64)"
echo "v=MCPv1; k=ed25519; p=${PUBLIC_KEY}"         # это значение TXT-записи на eolian.app
```

Добавить TXT-запись в Cloudflare DNS (имя `@`), подождать несколько минут, затем из папки
`docs/listing`:

```sh
PRIVATE_KEY="$(openssl pkey -in key.pem -noout -text | grep -A3 'priv:' | tail -n +2 | tr -d ' :\n')"
mcp-publisher login dns --domain eolian.app --private-key "${PRIVATE_KEY}"
mcp-publisher publish
```

На macOS системный `openssl` не умеет Ed25519, нужен `brew install openssl`.
Документация: https://modelcontextprotocol.io/registry/authentication

## 3. ChatGPT

Нужна проверка личности или компании в настройках организации OpenAI.

1. Упаковать: `cd docs/listing/openai-plugin && zip -r ../eolian-plugin.zip .`
2. Загрузить ZIP, в Review details вписать тестовый аккаунт и кейсы.
3. Подтверждение домена: портал выдаст токен. Пришлите его в проект, его надо положить в
   `apps/web/public/.well-known/openai-apps-challenge`.
4. Записать короткое видео с работой коннектора и дать ссылку (это можете только вы).

Требования: https://developers.openai.com/plugins/deploy/submission

## 4. Остальные каталоги

Smithery, Glama, mcp.so и подобные принимают адрес `https://eolian.app/mcp` через свои формы.
Их требования отдельно не проверялись.
