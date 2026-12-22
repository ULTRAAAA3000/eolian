# Каталоги: куда подавать и что вставлять

Правила проверены 22.12.2026. Подаёт только владелец. ChatGPT не подаём. Картинки лежат в файлах
проекта, папка `listing-kit` (логотипы 240, 400, 1024 и галерея из 5 снимков).

## Сначала (один раз)

1. Отправить письмо на `hello@eolian.app` и убедиться, что оно дошло (MX уже есть, доставку никто не подтверждал).
2. Создать тестовый аккаунт по [test-cases.md](test-cases.md) и прогнать кейсы на `https://eolian.app/mcp/account`.
3. Смержить PR с этим файлом: без него нет папки плагина и правок `server.json`.

## Готовые тексты

- **Name:** Eolian
- **URL:** https://eolian.app
- **Tagline (до 60):** Ask your AI for a website. Approve it. It's live.
- **One-liner:** A website CMS with no admin panel: your AI agent builds and edits, you approve.
- **Description (до 500):** Eolian is a cloud CMS with no admin panel. Connect your AI agent over MCP and ask for a
  website. It writes a draft, runs publish checks and gives you a review link. Nothing goes live until you approve.
  Change it later in plain words and roll back any version. Hosting is included, and there is a free domain checker.
  The open beta is free.
- **Long:** блок Description из [texts.md](texts.md).
- **Tags:** website builder, CMS, AI agents, MCP, developer tools
- **MCP URL:** `https://eolian.app/mcp` (без аккаунта), `https://eolian.app/mcp/account` (со входом)
- **Репозиторий:** https://github.com/ultraaaa3000/eolian

## Волна 1: сразу

### 1. Claude, коннектор

https://claude.ai/directory/manage → Submit new → MCP connector. Шаги и поля: [README.md](README.md).
Бесплатно, нужен платный план Claude.

### 2. Claude, плагин (после мержа)

Там же: Submit new → Plugin bundle. Repository `ultraaaa3000/eolian`, Plugin path `plugins/eolian` → Validate.
Data handling: сам плагин ничего не хранит; отправляет на eolian.app только аргументы вызовов (это наш
коннектор). Сервис хранит аккаунт и сайты, пока пользователь их не удалит. Не для детей.
Подключить свой GitHub к Claude, отметить 4 согласия → Submit for review, затем Publish.
https://claude.com/docs/plugins/submit

### 3. Cursor Marketplace (после мержа)

https://cursor.com/marketplace/publish → ссылка на репозиторий. Манифест: `.cursor-plugin/marketplace.json`,
папка `plugins/eolian`. Бесплатно, проверяют вручную.

### 4. Official MCP Registry (из него берут Glama, PulseMCP и VS Code)

Windows: команды из https://modelcontextprotocol.io/registry/quickstart (шаг 3), нужен `openssl` (есть в Git Bash).
macOS: `brew install mcp-publisher openssl`. Дальше из папки `docs/listing` (в Windows в Git Bash):

```sh
openssl genpkey -algorithm Ed25519 -out ~/eolian-mcp-key.pem   # хранить у себя, не в репозитории
PUBLIC_KEY="$(openssl pkey -in ~/eolian-mcp-key.pem -pubout -outform DER | tail -c 32 | base64)"
echo "v=MCPv1; k=ed25519; p=${PUBLIC_KEY}"   # добавить в Cloudflare: TXT, имя @
# подождать несколько минут
PRIVATE_KEY="$(openssl pkey -in ~/eolian-mcp-key.pem -noout -text | grep -A3 'priv:' | tail -n +2 | tr -d ' :\n')"
mcp-publisher login dns --domain eolian.app --private-key "${PRIVATE_KEY}"
mcp-publisher publish
```

Проверка: https://registry.modelcontextprotocol.io/v0.1/servers?search=app.eolian

## Волна 2: после реестра

| Каталог                                                                | Что сделать                                                                                                                      |
| ---------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| [Glama](https://glama.ai/mcp/connectors)                               | Подхватит сам (раз в час). Открыть свою страницу → Claim ownership → TXT `_glama-claim` в Cloudflare с токеном, который покажут. |
| [PulseMCP](https://www.pulsemcp.com)                                   | Ничего: приём заявок на паузе, берут из реестра.                                                                                 |
| [mcpservers.org](https://mcpservers.org/submit)                        | Форма, выбрать Free (до 2 недель). Category: Development, галочка remote, Registry name `app.eolian/eolian`.                     |
| [Smithery](https://smithery.ai/new)                                    | Вставить `https://eolian.app/mcp`. Источники расходятся, принимают ли новые серверы. Если формы нет, пропустить.                 |
| [awesome-mcp-servers](https://github.com/punkpeye/awesome-mcp-servers) | После Glama: PR с одной строкой (ниже).                                                                                          |
| [Docker MCP Catalog](https://github.com/docker/mcp-registry)           | PR: три файла из [docker/](docker) в `servers/eolian/`.                                                                          |
| [Cline](https://github.com/cline/mcp-marketplace)                      | New issue: ссылка на репозиторий, `logo-400.png`, текст ниже. Смотрят на популярность, могут отложить.                           |
| GitHub MCP Registry (галерея VS Code)                                  | Discussion ниже. Отбор вручную, критерии закрыты, многим не отвечают.                                                            |

Строка для awesome-mcp-servers (раздел выбрать по смыслу, вместо `GLAMA_URL` адрес страницы):

```
- [Eolian](https://eolian.app) ([Glama](GLAMA_URL)) ☁️ - Build, publish and roll back websites by asking, with owner approval before anything goes live. Includes a free domain checker.
```

Cline, «Reason for addition»:

> Eolian is a remote MCP server (https://eolian.app/mcp, no key needed) that lets an agent put a website online and
> change it later. Drafts, publish checks and owner approval keep the agent from breaking a live site.

GitHub, https://github.com/github/github-mcp-server/discussions, заголовок
`Onboarding request: app.eolian/eolian for GitHub MCP Registry`:

> Please add Eolian to the GitHub MCP Registry. It is published in the MCP Registry as app.eolian/eolian
> (remote Streamable HTTP, https://eolian.app/mcp). It builds, publishes and rolls back websites, with owner
> approval, and includes a domain checker. Repository: https://github.com/ultraaaa3000/eolian

VS Code отдельной заявки не имеет. Для Antigravity и Windsurf формы подачи я не нашёл: люди добавляют по URL.

## Волна 3: запуски, не раньше 5 января

В праздники запуск увидят мало людей, а Uneed открывает бесплатные запуски только с 1 января.

### Product Hunt (бесплатно, свой личный аккаунт)

https://www.producthunt.com → Submit. Name, Tagline и Description сверху, Thumbnail `logo-240.png`,
Gallery: 5 картинок по порядку, до 3 тегов, можно запланировать за 30 дней. Старт дня в 10:01 по Киеву.
Просить голоса нельзя, просить посмотреть и написать мнение можно.

Первый комментарий (черновик, лучше переписать своими словами):

> Hi, I'm Artem. AI tools make a website in minutes, but changing it later is still the hard part. Eolian gives your
> agent a safe place to work: drafts, checks, a preview, and nothing goes live until you press Publish. There is no
> admin panel to learn. The beta is free. What would you want your agent to do with your site?

### Hacker News, Show HN

https://news.ycombinator.com/submit. Заголовок: `Show HN: Eolian – websites your AI agent edits, you approve`,
URL `https://eolian.app/start` (пробуется без аккаунта). **Текст и ответы пишите сами:** правила HN запрещают
сгенерированные и отредактированные ИИ комментарии. О чём сказать: зачем сделали, черновик и подтверждение, MCP,
что сайты статические, что бета.

### Остальные бесплатные

| Площадка                                      | Заметка                      |
| --------------------------------------------- | ---------------------------- |
| [Peerlist Launchpad](https://peerlist.io)     | нужен подтверждённый профиль |
| [SaaSHub](https://www.saashub.com)            | подать продукт               |
| [AlternativeTo](https://alternativeto.net)    | аккаунт, листинг проверяют   |
| [Uneed](https://www.uneed.best)               | с 1 января                   |
| [Indie Hackers](https://www.indiehackers.com) | пост своими словами          |

## Не берём

Платные: mcp.so (39 $), BetaList, MicroLaunch, TopAI.tools. Fazier и Aura++ бесплатны только за их бейдж на нашем
сайте. StartupBase и PeerPush: очередь в месяцы.
