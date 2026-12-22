# Eolian: запуск и настройка (пошаговый чек-лист)

Весь код написан и лежит в `main`. Осталось завести ключи и включить настройки. Этот документ
один на весь проект: идите сверху вниз, ставьте галочки. Каждый шаг говорит, **где** (какой
Worker или панель), **как называется** переменная и **как получить значение**.

Обозначения: ⬜ сделать вам, ✅ уже сделано или само, ❓ проверить глазами, 🔜 на потом.
Состояние на 20.12.2026.

---

## 0. Как устроено (2 минуты, чтобы понимать, что куда)

| Что                             | Где живёт                                | Адрес                                  |
| ------------------------------- | ---------------------------------------- | -------------------------------------- |
| Лендинг, Doctor, MCP            | Worker **`eolian`** (`apps/web`)         | `eolian.app`, `eolian.app/mcp`         |
| Дашборд, вход, согласие агентов | тот же Worker `eolian`                   | `dash.eolian.app`                      |
| Админка владельца               | тот же Worker `eolian`                   | `eolian.app/admin`                     |
| Сайты клиентов                  | Worker **`eolian-serve`** (`apps/serve`) | `имя.eolian.fyi`, свои домены клиентов |
| Vane (расширение)               | отдельный проект Vane (Cloudflare Pages) | `vaneapp.dev`                          |
| Gladnod (расширение)            | отдельный Worker `gladnod`               | `gladnod.cc`                           |

Хранилища создаются при деплое сами, по имени (объявлены в `cloudflare.config.ts`): D1
`eolian-waitlist`, D1 `eolian-cms`, R2 `eolian-cms-files`. Таблицы Worker создаёт и мигрирует сам
при первом обращении, ничего запускать не нужно (кроме одной команды в Vane, шаг 6.2).

Где задавать переменные и секреты: **Cloudflare** → **Workers & Pages** → нужный Worker →
**Settings** → **Variables and Secrets** → **Add**. Тип **Variable** виден, тип **Secret** после
сохранения прочитать нельзя, только заменить. После добавления значений нажмите **Deploy**
(Cloudflare сам предложит). Если при следующем деплое из GitHub значения пропали (не должны),
задайте их заново и сообщите мне.

Красная галочка «Workers Builds» на ветках с PR нормальна: Cloudflare не собирает превью-веток.
Важно, чтобы она была зелёной на `main`.

---

## 1. Минимальный путь: сервис работает (в этом порядке)

Цель этого блока: человек пишет агенту «сделай сайт», получает рабочую ссылку, закрепляет сайт за
собой, видит дашборд и получает письма. Без шагов 1.3-1.5 продукт работает урезанно: анонимная
публикация живёт по адресу `eolian.app/s/<имя>/`, вход выключен, письма не уходят.

### 1.1 Проверить, что D1 и R2 созданы ❓ (2 минуты)

1. Cloudflare → **Storage & databases** → **D1 SQL database**: должны быть `eolian-waitlist` и
   `eolian-cms`. → **R2 object storage**: бакет `eolian-cms-files`.
2. Если R2 просит согласиться с планом: **Purchase R2 Plan** (бесплатного лимита хватает),
   затем **Workers & Pages** → `eolian` → **Deployments** → у последнего деплоя **Retry**.
3. Проверка CMS одной командой:

```sh
curl -s https://eolian.app/mcp -H 'content-type: application/json' \
  -H 'accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' | head -c 600
```

Рядом с `doctor_check` должны быть `site_create`, `draft_write`, `publish`. Если только `doctor_*`,
D1/R2 не привязаны: вернитесь к пунктам 1-2.

### 1.2 Домены и Turnstile: заранее ⬜

Это самые долгие по ожиданию шаги, поэтому сначала они.

1. **`dash.eolian.app`**: **Workers & Pages** → `eolian` → **Settings** → **Domains & Routes** →
   **Add** → **Custom domain** → `dash.eolian.app`. DNS и сертификат Cloudflare создаст сам.
2. **`eolian.fyi`** (домен сайтов клиентов, куплен): **Websites** → **Add a site** → `eolian.fyi`,
   план Free, смените серверы имён у регистратора на те, что покажет Cloudflare. Зона должна быть в
   **том же аккаунте**, что `eolian.app`, и до создания проекта `eolian-serve` (иначе его деплой
   упадёт с понятной ошибкой про зону; тогда добавьте зону и перезапустите сборку).
3. DNS зоны `eolian.fyi`: запись **A**, имя `*`, значение `192.0.2.1`, **Proxied** (оранжевое
   облако). Адрес-заглушка нормален: отвечает Worker.
4. **Turnstile** (защита входа и админки от ботов): Cloudflare → **Turnstile** → **Add widget**,
   режим **Managed**, Hostnames: `eolian.app` и `dash.eolian.app` (для проверок у себя можно
   `localhost`). Сохраните **Site key** и **Secret key**: они нужны на шагах 1.4, 1.5 и 2.1.

### 1.3 Сайты клиентов: Worker `eolian-serve` ⬜

1. **Workers & Pages** → **Create** → подключите репозиторий `ULTRAAAA3000/eolian`, имя Worker
   `eolian-serve`, корневая папка `apps/serve`, команда сборки `pnpm build` (остальное как у
   проекта `eolian`). Маршрут `*/*` на зону `eolian.fyi` и cron раз в минуту уже прописаны в
   `apps/serve/cloudflare.config.ts`, руками ничего.
2. Переменная `SITES_DOMAIN` = `eolian.fyi` (без `https://`, без слэша) на Worker `eolian`.
   На `eolian-serve` она не нужна: домен там уже задан в коде.
3. Cloudflare Universal SSL покрывает `имя.eolian.fyi` (первый уровень) сам.
4. Проверка: опубликуйте тестовый сайт через агента (шаг 3) и откройте `https://<имя>.eolian.fyi/`.

Фоновые задачи (проверка после публикации с автооткатом, удаление анонимных сайтов через 48 часов)
работают после создания проекта, даже без домена.
Необязательно: `LIVE_CHECK_MODE` = `http` на `eolian-serve`: проверка после публикации ходит по
настоящему адресу сайта, строже.

### 1.4 Вход: Google OAuth и дашборд на поддомене ⬜

Нужен для входа в дашборд, закрепления анонимного сайта и подключения агентов «через аккаунт».
Пока не настроено, страницы входа честно пишут, что вход не включён.

1. https://console.cloud.google.com → создайте проект «Eolian».
2. **APIs & Services** → **OAuth consent screen** (в новом интерфейсе **Google Auth Platform**):
   тип **External**, название `Eolian`, ваша почта поддержки, домен `eolian.app`, ссылки
   `https://eolian.app/privacy` и `https://eolian.app/terms`, области только `openid`, `email`,
   `profile`.
3. **Credentials** → **Create credentials** → **OAuth client ID** → **Web application** →
   **Authorized redirect URIs**: `https://dash.eolian.app/api/auth/google/callback`
   (для локальной разработки можно ещё `http://localhost:4321/api/auth/google/callback`).
   Скопируйте **Client ID** и **Client secret**.
4. Вернитесь на consent screen и нажмите **Publish app**, иначе зайти смогут только тестовые
   пользователи. Для базовых областей проверка Google не нужна.
5. На Worker `eolian` добавьте: `GOOGLE_CLIENT_ID` (Variable), `GOOGLE_CLIENT_SECRET` (**Secret**),
   `DASH_URL` = `https://dash.eolian.app` (Variable, без слэша на конце).
6. Проверка: `https://eolian.app/dashboard` перекидывает на `dash.eolian.app/signin`, «Continue
   with Google» входит и открывает дашборд в корне `dash.eolian.app/` (без `/dashboard`). Подключите агента к
   `https://eolian.app/mcp/account`: окно согласия откроется на `dash.eolian.app`.

Что даёт `DASH_URL`: cookie входа привязана только к `dash.eolian.app` и недоступна ничему на
главном сайте; ссылки в письмах и «закрепить сайт» ведут туда; на `dash` закрыт индекс. Остаётся на
`eolian.app`: лендинг, Doctor, `/mcp` и `/mcp/account` (адрес для агентов не меняется),
`/oauth/token`, `/oauth/register`, формы `/f/…`. Если что-то пошло не так, удалите `DASH_URL`: всё
вернётся на `eolian.app`.

### 1.5 Письма: Resend ⬜

Нужен для: подтверждения waitlist, приветствия, писем при регистрации по паролю, уведомлений из
форм сайтов. Подробности: `docs/waitlist.md`.

1. https://resend.com → аккаунт → **Domains** → **Add domain** → `eolian.app` (регион EU).
2. Добавьте показанные DNS-записи в Cloudflare (**Websites** → `eolian.app` → **DNS**): SPF (TXT и
   MX на `send`), DKIM (TXT `resend._domainkey`), DMARC (TXT `_dmarc`:
   `v=DMARC1; p=none; rua=mailto:dmarc@eolian.app`). Копируйте значения точно; у этих записей
   облако **DNS only** (серое).
3. Дождитесь **Verified**. Отслеживание открытий и кликов оставьте **выключенным** (на странице
   приватности мы обещаем, что трекинга нет).
4. **API Keys** → ключ с правом **Sending access** только на этот домен.
5. На Worker `eolian`: `RESEND_API_KEY` (**Secret**).
6. Необязательно: `WAITLIST_FROM` (по умолчанию `Eolian <hello@eolian.app>`), `WAITLIST_REPLY_TO`
   (куда идут ответы). Почтовый ящик `hello@eolian.app` заведите (Cloudflare **Email Routing**
   пересылает на ваш личный адрес бесплатно).
7. Если люди уже записались в waitlist, а ключа не было: задайте секрет `WAITLIST_ADMIN_TOKEN`
   (длинная случайная строка, см. «Как сгенерировать» ниже) и отправьте накопившиеся письма,
   повторяя до `attempted: 0`:

```sh
curl -X POST https://eolian.app/api/waitlist/flush -H "Authorization: Bearer $WAITLIST_ADMIN_TOKEN"
```

Проверка: запишитесь в waitlist на `eolian.app`, придёт письмо с кнопкой подтверждения.

### 1.6 Вход по email и паролю ⬜ (после 1.4 и 1.5)

Включается сам, когда на Worker `eolian` заданы **оба** Turnstile-значения **и** работает Resend.
Пока чего-то нет, форма на `/signin` пишет «not switched on yet», пароли не принимаются.

1. На Worker `eolian`: `TURNSTILE_SITE_KEY` (Variable) и `TURNSTILE_SECRET_KEY` (**Secret**) из
   шага 1.2.4.
2. Проверка: `/signup` → письмо «Confirm your email» → кнопка → вы в `/dashboard`. Выйти, войти
   паролем, проверить «Forgot password».
3. Тестовые ключи Cloudflare для проверки без реального виджета: сайт `1x00000000000000000000AA`,
   секрет `1x0000000000000000000000000000000AA` (всегда проходят). На боевой не ставьте.

Как это устроено, чтобы знать, что обещаете пользователям: аккаунт создаётся только после клика по
ссылке из письма (24 часа); пароль PBKDF2-SHA256 с солью, 100 000 итераций (максимум Workers);
10 неудачных входов на почту или 20 с IP за 15 минут блокируют вход на 15 минут; письма (регистрация,
сброс) ограничены 3 в час на почту и 10 в час на IP; форма не выдаёт, есть ли аккаунт с такой
почтой; сброс действует 1 час, один раз и закрывает остальные сессии; если почта уже есть у
аккаунта Google, пароль и Google ведут в один и тот же аккаунт.

---

## 2. Админка владельца и расширения ⬜

### 2.1 Админка `/admin` (10 минут)

Ваша личная панель (пользователи, сайты, модерация, waitlist, Doctor, система). Пока секреты не
заданы, любой адрес `/admin/...` отвечает обычной страницей 404. Описание: `docs/admin.md`.
Живёт на `eolian.app/admin` (не на `dash`). Нужны Turnstile-ключи из 1.6.

1. На компьютере, в папке репозитория (нужен Node 22): `node scripts/admin-setup.mjs --totp`.
   Скрипт спросит пароль (от 12 символов, ввод скрыт, никуда не уходит) и напечатает значения и
   ссылку `otpauth://` для приложения-аутентификатора (Google Authenticator, 1Password, Aegis).
2. На Worker `eolian`:

| Имя                    | Тип    | Значение                                    |
| ---------------------- | ------ | ------------------------------------------- |
| `ADMIN_USERNAME`       | Secret | любой логин от 3 символов                   |
| `ADMIN_PASSWORD_HASH`  | Secret | строка `pbkdf2$...` из скрипта              |
| `ADMIN_SESSION_SECRET` | Secret | строка из скрипта (не короче 32 символов)   |
| `ADMIN_TOTP_SECRET`    | Secret | строка из скрипта (необязательно, но лучше) |

3. Откройте `https://eolian.app/admin/login`: логин, пароль, код из приложения.

Заметки: 5 неверных попыток с адреса блокируют вход на 15 минут; сессия максимум 8 часов, закрывается
после часа бездействия; «Sign out everywhere» на странице Security завершает все сессии. Забыли
пароль: запустите скрипт заново и замените `ADMIN_PASSWORD_HASH`. Потеряли телефон: уберите
`ADMIN_TOTP_SECRET` (вход по паролю), затем создайте новый. Любое неверное значение (секрет
короче 32 символов, битый TOTP) выключает панель целиком: это защита от случайной настройки без пароля.

Модерация (`docs/moderation.md`): жалобы с `eolian.app/report` и подозрительные сайты появляются в
`/admin/moderation`. Чтобы получать письмо о каждой жалобе, добавьте на Worker `eolian` секрет
`ABUSE_EMAIL` с вашим ящиком (нужен Resend из 1.5). Заголовок письма: `Abuse report: <сайт>`.

### 2.2 Расширения: что ввести (3 минуты)

Во вкладке **Extensions** дашборда человек подключает Vane и Gladnod. Их ключи хранятся в базе
**зашифрованными** (AES-GCM). Всё остальное уже в коде: таблицы базы, экраны, адреса возврата.
Вам нужно ввести ровно два значения на Worker `eolian`:

| Имя                 | Тип      | Куда вставить                                                            | Пример          |
| ------------------- | -------- | ------------------------------------------------------------------------ | --------------- |
| `EXTENSIONS_SECRET` | Secret   | Cloudflare → Workers → `eolian` → Settings → Variables and Secrets → Add | из скрипта ниже |
| `SITES_DOMAIN`      | Variable | там же (уже есть, если сделан шаг 1.3)                                   | `eolian.fyi`    |

1. В папке репозитория (Node 22): `node scripts/extensions-setup.mjs`. Скрипт сам создаёт случайное
   значение `EXTENSIONS_SECRET` и печатает его, готовую команду `wrangler secret put` и путь в
   дашборде. Сохраните значение в менеджере паролей. Запускать один раз.
2. Вставьте значение (тип **Secret**), нажмите Deploy.
3. Проверка без догадок: `/admin` → **System**. Строки «Extensions: EXTENSIONS_SECRET» и
   «Extensions: SITES_DOMAIN» должны быть `ok`. Если нет, там написано, что не так (нет значения,
   короче 24 символов, `SITES_DOMAIN` с `https://`). В дашборде на вкладке Extensions тоже видно
   предупреждение, пока секрета нет.
4. Для локальной работы: скопируйте `apps/web/.dev.vars.example` в `apps/web/.dev.vars`. В файле
   перечислены все переменные Worker `eolian` с комментариями.
5. **Если секрет потерять или заменить, все подключения расширений перестанут открываться**: людям
   придётся подключить сервисы заново (аккаунты и сайты не пострадают).

Больше для расширений **ничего вводить не нужно**. Необязательные переменные в чужих репозиториях
(`EOLIAN_RETURN_ORIGINS` у Gladnod, `EOLIAN_CONNECT_HOSTS` у Vane) нужны только для нестандартных адресов.
Остаются шаги, которые возможны только у вас: миграция Vane (2.4, п. 2), проверка деплоев Gladnod и Vane.

### 2.3 Gladnod: баннер cookies (код уже влит, `gladnod` PR #64 смержен)

Человек нажимает **Set up with Gladnod**, регистрируется/входит в Gladnod, жмёт **Allow** и
возвращается подключённым. Скрипт баннера Eolian вставляет в `<head>` при отдаче страницы сам.

1. ❓ Убедитесь, что последний деплой Worker `gladnod` зелёный и страница
   `https://gladnod.cc/connect/eolian` открывается. Миграция базы (`0021_partner`) применяется сама
   при первом запросе; если нет, в папке `gladnod`: `npm run db:migrate`.
2. Новых секретов у Gladnod нет. Разрешённые адреса возврата уже включают `eolian.app`,
   `dash.eolian.app`, `eolian.fyi`, `dash.eolian.fyi`. Другой адрес (например, тестовый): переменная
   `EOLIAN_RETURN_ORIGINS` на Worker `gladnod` (через запятую, с `https://`).
3. Нужны `SITES_DOMAIN` на `eolian` (1.3) и `EXTENSIONS_SECRET` (2.2): баннер
   привязывается к адресу `имя.домен`; без `SITES_DOMAIN` будет «sites domain is not set up».
4. Проверка: Extensions → Gladnod → Set up → Allow → Open Gladnod → сайт → Add the banner → в
   исходнике сайта ищите `<script src="https://gladnod.cc/s/…" data-eolian-ext="gladnod">`.

Где показывать баннер (страницы, регионы), решается в настройках Gladnod (кнопка «Placement in
Gladnod»). Правил для отдельных страниц пока нет.

### 2.4 Vane: Post, Analytics, Inbox (PR #282 и #283 в `vaneapp` смержены)

Кнопка **Set up** ведёт на `https://vaneapp.dev/connect/eolian`: вход/регистрация в Vane и
**Allow**; ключ «Eolian» создаётся при обмене кода и нигде не хранится в читаемом виде.

1. ❓ Убедитесь, что последний деплой Vane на Cloudflare Pages зелёный.
2. ⬜ **Одна обязательная команда.** В папке проекта `vaneapp` (нужен `npx wrangler login` в вашем
   аккаунте Cloudflare): `npm run db:migrate:eolian-connect`. Создаёт таблицу одноразовых кодов
   (`wrangler d1 execute vane-db --remote --file=./migrations/0054-eolian-connect.sql`). Без неё
   кнопка Allow выдаёт ошибку (вставка ключа вручную работает и так).
3. Адрес возврата: по умолчанию в Vane разрешены `eolian.app` и `dash.eolian.app`. Другой адрес:
   переменная `EOLIAN_CONNECT_HOSTS` в проекте Vane (хосты через запятую).
4. Inbox в Vane сейчас закрытое превью: пока модуль Inbox не открыт в админке Vane (**Modules**),
   на вкладке Inbox в Eolian будет «module not available». Это нормально.
5. Проверка: Extensions → Vane → Set up → Allow → Post (составить и отправить пост), Analytics.

🔜 Расширение **Visora** ещё не сделано (репозиторий подключён, экранов нет).

---

## 3. Как протестировать Eolian (для не-разработчика)

**Отдельного «тестового Claude» не нужно.** Eolian это сервер-инструмент (MCP). Ваш обычный
Claude подключается к нему по ссылке, как к плагину, и дальше вы просто говорите с ним по-русски.

### 3.0 Что работает сразу, а что ждёт ваших ключей

| Что                                                                                                    | Нужно заранее                                |
| ------------------------------------------------------------------------------------------------------ | -------------------------------------------- |
| Doctor (`eolian.app/doctor`, инструменты в MCP)                                                        | ничего, работает                             |
| Анонимный MCP `https://eolian.app/mcp`: создать сайт, правки, публикация, ссылка `eolian.app/s/<имя>/` | ничего (D1/R2 создаются при деплое)          |
| Красивый адрес `<имя>.eolian.fyi`                                                                      | шаг 1.2 и 1.3 (домен, Worker `eolian-serve`) |
| Вход, дашборд, закрепление сайта за собой                                                              | шаг 1.4 (Google OAuth)                       |
| MCP с аккаунтом `https://eolian.app/mcp/account`                                                       | шаг 1.4 (согласие требует входа)             |
| Письма (waitlist, формы, сброс пароля)                                                                 | шаг 1.5 (Resend)                             |
| Расширения Vane и Gladnod                                                                              | шаги 2.2, 2.3, 2.4                           |

Самый быстрый старт: только анонимный MCP, это 2 минуты и ключей не просит.

### 3.1 Подключить к Claude (claude.ai)

1. **Settings** → **Connectors** → **Add custom connector**.
2. Name: `Eolian`. URL: `https://eolian.app/mcp`. Сохранить. (Если хотите, чтобы сайты сразу
   принадлежали вашему аккаунту, вставьте `https://eolian.app/mcp/account`: откроется страница
   входа и согласия, это работает после шага 1.4.)
3. В новом чате включите коннектор Eolian (значок инструментов под полем ввода).

Claude Code (терминал): `claude mcp add --transport http eolian https://eolian.app/mcp`,
затем `/mcp` внутри Claude Code для проверки.

### 3.2 Что писать (по порядку)

1. «Проверь сайт example.com через Eolian Site Doctor.» Ответ: оценка, находки, как исправить.
2. «Сделай через Eolian одностраничный сайт кофейни Latte: герой, меню, контакты, мобильная
   версия. Проверь и опубликуй.» Claude вызовет создание сайта, запишет черновик, проверки и
   публикацию, и даст ссылку. Откройте её на компьютере и телефоне.
3. «Измени заголовок на ... и опубликуй снова», затем «Откати к предыдущей версии».
4. «Добавь форму обратной связи.» Отправьте тестовое сообщение со страницы (письмо придёт после 1.5).
5. «Дай ссылку, чтобы закрепить сайт за мной.» Откройте ссылку, войдите через Google (после 1.4):
   сайт появится в дашборде с версиями.
6. Расширения: в дашборде **Extensions** → Vane или Gladnod → Set up → Allow (после 2.x).

Если Claude пишет, что не видит инструментов: коннектор выключен в этом чате, или URL
введён с опечаткой. Проверка из терминала: шаг 1.1 (`curl` на `/mcp`).

---

### 3.3 Финальный прогон (smoke test)

Делайте после шагов 1.x и 2.x, по порядку. Если шаг красный, смотрите раздел 6.

1. `curl` из 1.1 показывает CMS-инструменты. `https://eolian.app/api/health` отвечает
   `{"ok":true,...}`.
2. Waitlist: запишитесь со своей почтой на `eolian.app`, придёт письмо, подтвердите.
3. Doctor: проверьте любой публичный сайт на `eolian.app/doctor`, отчёт открывается.
4. Подключите Claude: **Settings** → **Connectors** → **Add custom connector** →
   `https://eolian.app/mcp` (анонимно) или `https://eolian.app/mcp/account` (с входом).
5. Скажите агенту: «Сделай сайт кофейни и опубликуй». Он создаст сайт и даст ссылку вида
   `https://<имя>.eolian.fyi/` (до шага 1.3 это `eolian.app/s/<имя>/`). Откройте на телефоне тоже.
6. Ссылка для закрепления приходит вместе с публикацией (новую даёт `site_claim_link`); откройте её
   или вставьте в дашборде в «Add a site with a claim link»: сайт в `/dashboard` с
   версиями, «Restore» и «Edit text».
7. Попросите добавить форму контакта: сообщение приходит вам на почту и появляется в дашборде.
8. Сломайте что-то намеренно (ссылка на несуществующую страницу): публикация блокируется
   проверкой C-001.
9. Регистрация паролем (1.6): `/signup` → письмо → вход → «Forgot password».
10. Админка: `/admin/login`, раздел System health без красного.
11. Расширения: Gladnod (баннер в исходнике сайта) и Vane (Post + Analytics, см. 2.3 и 2.4).
12. Удаление аккаунта (внизу `/dashboard`, «Delete account») проверьте на **тестовом** аккаунте:
    удаляет аккаунт, сайты, файлы, сообщения форм и домены безвозвратно.

---

### Подтверждение публикации и превью

Настраивать нечего. У сайта с владельцем агент не публикует сам: он даёт ссылку на экран «до/после»,
а публикует владелец кнопкой в дашборде (письмо о запросе уходит, когда задан `RESEND_API_KEY`). Отключается
на странице сайта кнопкой «Let agents publish». Скриншоты для агента делает Cloudflare Browser Run: на
бесплатном плане 10 минут браузера в день, при исчерпании остаются обычные ссылки.

Проверка: в `dash` откройте свой сайт, попросите агента что-нибудь изменить и опубликовать, затем нажмите Review.

## 4. Необязательное (после запуска), по полезности

### 4.1 Правила WAF (10 минут), рекомендую до публичного анонса

Приложение считает лимиты само, но счётчики приблизительные (KV не атомарен, это риск R-03 из
аудита `docs/security-audit.md`). Жёсткий внешний слой: **Websites** → `eolian.app` →
**Security** → **WAF** → **Rate limiting rules**, действие **Block** на 10 минут:

| Что                | Условие (URI Path)                    | Лимит          |
| ------------------ | ------------------------------------- | -------------- |
| Site Doctor и MCP  | начинается с `/api/doctor` или `/mcp` | 60 за 10 минут |
| Формы сайтов       | начинается с `/f/`                    | 30 за 10 минут |
| Регистрация OAuth  | равно `/oauth/register`               | 20 за час      |
| Вход и регистрация | начинается с `/api/auth/`             | 30 за 10 минут |
| Waitlist           | равно `/api/waitlist`                 | 10 за час      |

Бесплатный план даёт ограниченное число правил: берите по важности сверху вниз (при нехватке
объедините в одно по `or`).

### 4.2 KV для Site Doctor (необязательно)

Без него кэш и лимиты Doctor живут в памяти воркера и не общие. **Storage & databases** → **KV** →
**Create** (имя `eolian-doctor`), затем `eolian` → **Settings** → **Bindings** → **Add** →
**KV namespace**, имя переменной **`DOCTOR_KV`**. Подробнее: `docs/site-doctor.md`. Тонкая настройка
(Variables): `DOCTOR_CACHE_TTL_SECONDS`, `DOCTOR_SCAN_LIMIT`, `DOCTOR_SCAN_WINDOW_SECONDS`.

### 4.3 Google Search Console и трафик Cloudflare в админке (15 минут)

Страница **Traffic & SEO** в админке. Пока ничего не задано, она показывает инструкцию. Части
независимы.

**Search Console** (только чтение):

1. В [Search Console](https://search.google.com/search-console) добавьте ресурс `eolian.app`
   (лучше «Домен», подтверждение DNS TXT в Cloudflare), отправьте `https://eolian.app/sitemap.xml`.
   В репозитории уже лежит файл подтверждения `google0ede6a60a79a5c5e.html` (для способа «Префикс URL»)
   и `BingSiteAuth.xml` для Bing Webmaster.
2. В Google Cloud Console (можно тот же проект): включите **Google Search Console API**
   (APIs & Services → Library).
3. **IAM & Admin** → **Service Accounts** → Create (роли не нужны) → вкладка **Keys** → Add key →
   **JSON**. Файл не публиковать.
4. В Search Console: **Settings** → **Users and permissions** → Add user: email сервисного
   аккаунта (`...@...iam.gserviceaccount.com`), доступ **Restricted**.
5. На Worker `eolian`: Secret `GSC_SERVICE_ACCOUNT_JSON` = **всё содержимое** JSON-файла; Variable
   `GSC_SITE_URL` = `sc-domain:eolian.app` (для «Домен») или `https://eolian.app/` (для «Префикс
   URL», со слэшем).

Данные Google отстают примерно на 2 дня.

**Cloudflare** (нагрузка на edge, включает ботов, это не «посетители»):

1. **My Profile** → **API Tokens** → Create Token → Custom: **Zone → Analytics → Read**, ресурс
   только зона `eolian.app`.
2. **Zone ID** со страницы Overview зоны.
3. На Worker `eolian`: Secret `CF_ANALYTICS_TOKEN`, Variable `CF_ANALYTICS_ZONE_ID`.

### 4.4 Юридическое и реквизиты

- `/terms`, `/privacy`, `/cookies`, `/dpa`, `/imprint` написаны от AKERR-SHY s.r.o. по коду
  продукта, юрист их не проверял. Реквизиты и контактный адрес меняются в
  `apps/web/src/lib/legal.ts`. Новая функция с личными данными или новый подрядчик: сначала
  обновите `/privacy` и `/dpa` (о новом субподрядчике сообщить за 14 дней).
- Адрес `hello@eolian.app` из всех политик должен принимать письма. Проще всего: Cloudflare →
  зона `eolian.app` → Email → Email Routing → включить и переслать `hello@` на ваш ящик.
- Запросы на удаление данных по email (hello@): срок до 30 дней по GDPR, ответ за вами. Само
  удаление аккаунта есть в дашборде.
- Проверка товарного знака Eolian (USPTO, EUIPO, Чехия) и свободных хендлов не делалась.

### 4.5 GitHub

Мои права не позволяют менять настройки репозитория. Если хотите, сами: **Settings** → **Branches**
→ ruleset для `main` (требовать проверку **verify**, запретить force-push); **Settings** →
**General** → **Pull Requests** → **Automatically delete head branches**.

### 4.6 Свои домены клиентов (Cloudflare for SaaS)

Человек подключает домен, который уже купил у своего регистратора (мы домены не продаём). В кабинете
сайта он добавляет домен, создаёт у регистратора две записи и жмёт **Check**:

- **TXT** `_eolian-challenge.<домен>` со значением, уникальным для этого сайта (доказывает, что домен
  его). Пока записи нет, сертификат не запрашивается и домен не обслуживается. Неподтверждённая
  заявка удаляется через 3 дня и никому не мешает занять имя.
- **CNAME** `<домен>` → `domains.eolian.fyi`.

Раз в сутки `eolian-serve` перепроверяет TXT. Если записи нет 3 дня подряд, домен отключается. Тот,
кто контролирует DNS сейчас, всегда может забрать домен себе своей TXT-записью.

**Настройка (один раз, ~15 минут).** Нужны деплой этой версии `eolian` и `eolian-serve`.

1. dash.cloudflare.com → зона **`eolian.fyi`** → **SSL/TLS** → **Custom Hostnames** → включить
   **Cloudflare for SaaS** (может попросить подтвердить способ оплаты).
2. Та же зона → **DNS** → **Records** → добавить две записи, обе **Proxied** (оранжевое облако):
   - **AAAA**, имя `fallback`, адрес `100::` (сервера за ним нет, запросы забирает Worker);
   - **CNAME**, имя `domains`, цель `fallback.eolian.fyi`.
3. **SSL/TLS** → **Custom Hostnames** → **Fallback Origin** → `fallback.eolian.fyi` →
   **Add Fallback Origin**. Дождаться статуса **Active**.
4. Проверить **Workers Routes** той же зоны: там должен быть маршрут `*/*` на Worker `eolian-serve`
   (он задан в коде и появляется при деплое). Ничего добавлять не нужно.
5. Профиль (справа вверху) → **API Tokens** → **Create Token** → **Create Custom Token**:
   разрешение **Zone** → **SSL and Certificates** → **Edit**; Zone Resources: **Include** →
   **Specific zone** → `eolian.fyi`. Скопировать токен (показывается один раз).
6. Zone ID: страница **Overview** зоны `eolian.fyi`, справа внизу (**API** → Zone ID).
7. **Workers & Pages** → Worker **`eolian`** (не `eolian-serve`) → **Settings** → **Variables and
   Secrets**:
   - `CF_API_TOKEN`, тип **Secret**, значение из шага 5;
   - `CF_SAAS_ZONE_ID`, тип Text, значение из шага 6;
   - `CUSTOM_DOMAIN_TARGET`, тип Text, `domains.eolian.fyi`.
     Нажать **Deploy**. Нужны все три, иначе в кабинете написано «not switched on yet».
8. Проверка: в кабинете любого своего сайта → **Domain** → добавить поддомен своего домена
   (например `test.ваш-домен.com`), создать обе записи, нажать **Check**. Статус `active` обычно
   появляется за несколько минут (обновите страницу).

**Корневой домен без `www`** (`example.com`): обычный CNAME там ставить нельзя. Работает, если
регистратор умеет CNAME flattening / ALIAS / ANAME, но Cloudflare официально гарантирует это только
с платным Apex Proxying (Enterprise). Надёжный путь для клиента: подключить `www.example.com`, а с
корня настроить у регистратора перенаправление на `www`.

**Сколько стоит:** первые **100 доменов бесплатно**, дальше **$0,10 в месяц** за каждый (до 50 000);
сертификаты входят ([тарифы Cloudflare](https://developers.cloudflare.com/cloudflare-for-platforms/cloudflare-for-saas/plans/),
проверено 22.12.2026). Запросы к таким сайтам идут в обычную квоту Workers Paid. На один сайт
максимум 3 домена.

### 4.7 Прочие рекомендации аудита (по желанию)

- **R-02**: подать `eolian.fyi` в **Public Suffix List** (изолирует cookie между сайтами клиентов).
- **R-05**: контакт для жалоб на фишинг (abuse@) и ссылка «report» на сайтах; блокировка уже есть
  в админке.
- Мониторинг и расходы: Cloudflare **Notifications** (падения Workers) и **Billing** →
  **Notifications** (лимит трат). Тариф сейчас Workers Paid ($5 в месяц), следите за запросами,
  операциями D1 и объёмом R2.
- Резервные копии D1: есть Time Travel (до 30 дней на платном плане); регулярную выгрузку добавим
  отдельной cron-задачей.

---

### 4.8 Eolian Touch: правки дизайна мышкой и пальцем

Расширение: сначала Extensions → Eolian Touch → Install, потом переключатель **Design** в редакторе
страницы. Прямые правки (размер, отступы, цвет, порядок блоков)
работают сразу, ключи не нужны. Для просьб словами («сделай спокойнее») модели пробуются по очереди:

1. Cloudflare Workers AI (привязка `AI` объявлена в коде). 10 000 нейронов в день бесплатно, сверх
   этого Cloudflare **списывает деньги** (у вас Workers Paid).
2. Groq, бесплатный тариф: ключ `GROQ_API_KEY` (console.groq.com → API Keys), Secret.
3. Claude Haiku: ключ `ANTHROPIC_API_KEY`, Secret, платно. Без него третьим идёт Qwen на
   Cloudflare (платно). Cloudflare иногда снимает модели с обслуживания (вызов отвечает 410): если
   просьбы перестали работать, панель показывает причину по каждой модели.

Потолок в коде: 30 просьб в день на аккаунт и 300 на весь сервис (`apps/web/src/lib/touch/actions.ts`).
Просьба отправляет модели тексты и стили выбранного участка страницы: Groq и Anthropic стоит
добавить в privacy policy как обработчиков. Качество бесплатных моделей на правках ещё не проверено;
другую модель Workers AI можно задать переменной `TOUCH_WORKERS_MODEL`.

### 4.9 Облачная сборка проектов (Cloudflare Containers)

Без этого всё работает как раньше: несобранному проекту сервис отвечает, какой командой его собрать.
С этим вошедший пользователь загружает исходники (Lovable, v0, Vite, Astro, Next со статическим
экспортом), а Eolian собирает и публикует их сам.

**Настройка (~5 минут), нужен Workers Paid.** **Workers & Pages** → **Create** → репозиторий
`ULTRAAAA3000/eolian`, имя Worker `eolian-build`, корневая папка `apps/build`, команда сборки
**`pnpm bundle`** (не `pnpm build`), остальное как у проекта `eolian`. Переменных и секретов нет.
Образ контейнера собирается из `apps/build/Dockerfile` во время деплоя, первый раз это дольше.

Кабинет сам замечает, что сборщик работает (в течение пары минут после деплоя), включать ничего не
нужно.

**Расходы и защита.** В $5 входит 25 GiB-часов памяти в месяц, это примерно 190 сборок по две
минуты на инстансе `standard-1`; дальше около $0,002 за сборку. В коде стоят пределы: 20 сборок в
месяц на аккаунт, 150 на весь сервис, до двух одновременно, не дольше 8 минут
(`packages/core/src/builds.ts`). Сборка идёт только для вошедших. В контейнере нет секретов, код из
загрузки работает не от root, а сеть ограничена реестрами пакетов и Google Fonts.

**Проверка:** в кабинете загрузите zip с исходниками Vite-проекта. Появится «waiting to be built»,
через несколько минут сайт опубликуется. Не заработало: лог сборки на странице сайта и логи Worker
`eolian-build`.

### 4.10 Eolian Slot: онлайн-запись

Extensions → Eolian Slot → Install, затем услуги и часы, «Switch booking on» и блок на страницу.
Письма Slot уходят через **Cloudflare Email Sending** (привязка `EMAIL` уже объявлена в конфигах
обоих Worker), Resend остаётся запасным. Что сделать один раз:

1. Нужен тариф Workers Paid: на Free Cloudflare шлёт письма только на подтверждённые адреса.
2. Cloudflare → **Compute → Email Service → Email Sending → Onboard Domain** → `eolian.app` → Done.
   Cloudflare сам добавит записи на `cf-bounce.eolian.app` (MX, SPF, DKIM). Если записи `_dmarc` ещё
   нет, добавит `v=DMARC1; p=reject;`. Если с `@eolian.app` пишет что-то ещё (не Resend и не
   Cloudflare), замените на `p=none`, иначе эти письма будут отклоняться.
3. Для запасного канала и напоминаний через него добавьте `RESEND_API_KEY` Secret-ом и на Worker
   **`eolian-serve`**.
4. Отправьте тестовую запись и проверьте, что письмо пришло (и не в спам).

Лимиты: в Workers Paid 3000 писем в месяц, дальше $0.35 за 1000. Свою суточную квоту Cloudflare для
новых аккаунтов держит небольшой и поднимает со временем (число не публикуется, смотрите Email
Sending → Settings → Limits, там же можно запросить больше). Когда она кончается, до 80 писем в день
уходит через Resend. Наш собственный потолок: `SLOT_DAILY_EMAILS`, по умолчанию 300, одинаковый на
обоих Worker. Подробнее: `docs/slot.md`.

### 4.11 Монитор, письма о проблемах и резервные копии (бесплатно)

Всё в [operations.md](operations.md): адрес для монитора `/api/health`, секрет `ALERT_EMAIL` и
переменная сборки `EOLIAN_BACKUP_BUCKET` на `eolian-serve`.

## 5. Все переменные и секреты в одном месте

«Secret» после сохранения читать нельзя, только заменить. Привязки `WAITLIST_DB`, `CMS_DB` (D1) и
`CMS_FILES` (R2) объявлены в коде и создаются сами; руками их не трогайте.

### Worker `eolian` (`apps/web`)

| Имя                                                                           | Тип                          | Нужно для             | Откуда значение                          | Шаг |
| ----------------------------------------------------------------------------- | ---------------------------- | --------------------- | ---------------------------------------- | --- |
| `SITES_DOMAIN`                                                                | Variable                     | сайты клиентов        | `eolian.fyi`                             | 1.3 |
| `DASH_URL`                                                                    | Variable                     | дашборд на поддомене  | `https://dash.eolian.app`                | 1.4 |
| `GOOGLE_CLIENT_ID`                                                            | Variable                     | вход Google           | Google Cloud, OAuth client               | 1.4 |
| `GOOGLE_CLIENT_SECRET`                                                        | Secret                       | вход Google           | Google Cloud, OAuth client               | 1.4 |
| `RESEND_API_KEY`                                                              | Secret                       | все письма            | Resend → API Keys                        | 1.5 |
| `WAITLIST_FROM`                                                               | Variable                     | нет                   | по умолчанию `Eolian <hello@eolian.app>` | 1.5 |
| `WAITLIST_REPLY_TO`                                                           | Variable                     | нет                   | ящик для ответов                         | 1.5 |
| `WAITLIST_ADMIN_TOKEN`                                                        | Secret                       | `/api/waitlist/flush` | случайная строка                         | 1.5 |
| `TURNSTILE_SITE_KEY`                                                          | Variable                     | вход паролем, админка | Turnstile → Site key                     | 1.6 |
| `TURNSTILE_SECRET_KEY`                                                        | Secret                       | вход паролем, админка | Turnstile → Secret key                   | 1.6 |
| `ADMIN_USERNAME`                                                              | Secret                       | админка               | любой логин                              | 2.1 |
| `ADMIN_PASSWORD_HASH`                                                         | Secret                       | админка               | `node scripts/admin-setup.mjs --totp`    | 2.1 |
| `ADMIN_SESSION_SECRET`                                                        | Secret                       | админка               | то же                                    | 2.1 |
| `ADMIN_TOTP_SECRET`                                                           | Secret                       | админка (2FA)         | то же                                    | 2.1 |
| `ABUSE_EMAIL`                                                                 | Secret                       | письма о жалобах      | ваш ящик                                 | 2.1 |
| `EXTENSIONS_SECRET`                                                           | Secret                       | расширения            | случайная строка, 24+ символа            | 2.2 |
| `SITE_URL`                                                                    | Variable                     | нет                   | по умолчанию `https://eolian.app`        |     |
| `DOCTOR_KV`                                                                   | KV bind                      | нет                   | KV `eolian-doctor`                       | 4.2 |
| `DOCTOR_CACHE_TTL_SECONDS`, `DOCTOR_SCAN_LIMIT`, `DOCTOR_SCAN_WINDOW_SECONDS` | Variable                     | нет                   | тонкая настройка Doctor                  | 4.2 |
| `GSC_SERVICE_ACCOUNT_JSON`                                                    | Secret                       | SEO в админке         | JSON сервисного аккаунта                 | 4.3 |
| `GSC_SITE_URL`                                                                | Variable                     | SEO в админке         | `sc-domain:eolian.app`                   | 4.3 |
| `CF_ANALYTICS_TOKEN`                                                          | Secret                       | трафик в админке      | токен Zone → Analytics → Read            | 4.3 |
| `CF_ANALYTICS_ZONE_ID`                                                        | Variable                     | трафик в админке      | Zone ID `eolian.app`                     | 4.3 |
| `CF_API_TOKEN`, `CF_SAAS_ZONE_ID`, `CUSTOM_DOMAIN_TARGET`                     | Secret / Variable / Variable | свои домены           | см. 4.6                                  | 4.6 |

### Worker `eolian-serve` (`apps/serve`)

| Имя                    | Тип       | Нужно для | Значение                              |
| ---------------------- | --------- | --------- | ------------------------------------- |
| `SITES_DOMAIN`         | Variable  | нет       | По умолчанию `eolian.fyi` (в коде)    |
| `LIVE_CHECK_MODE`      | Variable  | нет       | `http`: проверка по настоящему адресу |
| `RESEND_API_KEY`       | Secret    | нет       | запасной канал писем Slot, см. 4.10   |
| `ALERT_EMAIL`          | Secret    | нет       | письма о проблемах, operations.md     |
| `EOLIAN_BACKUP_BUCKET` | Build var | нет       | бакет для копий, operations.md        |

### Worker `gladnod` и проект Vane (чужие репозитории)

| Где              | Имя                     | Нужно | Значение                                                                  |
| ---------------- | ----------------------- | ----- | ------------------------------------------------------------------------- |
| Worker `gladnod` | `EOLIAN_RETURN_ORIGINS` | нет   | доп. адреса дашборда Eolian, через запятую, с `https://`                  |
| Проект Vane      | `EOLIAN_CONNECT_HOSTS`  | нет   | хосты Eolian через запятую (по умолчанию `eolian.app`, `dash.eolian.app`) |

### Как сгенерировать случайную строку

Для `EXTENSIONS_SECRET` и `WAITLIST_ADMIN_TOKEN` проще всего `node scripts/extensions-setup.mjs --all`. Вручную (нужен Node):

```sh
node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"
```

Или `openssl rand -base64 32`. Храните в менеджере паролей.

---

## 6. Если что-то не работает

| Симптом                                 | Что проверить                                                                                |
| --------------------------------------- | -------------------------------------------------------------------------------------------- |
| В `tools/list` только `doctor_*`        | D1/R2 не созданы или не привязаны (1.1), повторите деплой                                    |
| Деплой `main` красный                   | Лог сборки: **Workers & Pages** → `eolian` → **Deployments**                                 |
| Деплой `eolian-serve` падает про зону   | Зона `eolian.fyi` должна быть в аккаунте до деплоя (1.2.2), затем перезапуск                 |
| `/signin` пишет «not switched on»       | Нет `GOOGLE_CLIENT_ID`/`GOOGLE_CLIENT_SECRET` (1.4); для пароля ещё Turnstile и Resend (1.6) |
| Google: `redirect_uri_mismatch`         | Адрес в Google Cloud: `https://dash.eolian.app/api/auth/google/callback`, буква в букву      |
| Войти могут только вы                   | Consent screen в режиме Testing: **Publish app**                                             |
| Проверка «вы человек» не проходит       | В Turnstile не добавлен `dash.eolian.app` в Hostnames (1.2.4)                                |
| Письма не приходят                      | Домен не Verified в Resend или нет `RESEND_API_KEY`; ищите в спаме                           |
| `/admin/...` отвечает 404               | Админка выключена: не заданы все `ADMIN_*` и Turnstile, или значение неверное (2.1)          |
| Вкладка Extensions: подключить нельзя   | Нет `EXTENSIONS_SECRET` (2.2)                                                                |
| Gladnod: «sites domain is not set up»   | Нет `SITES_DOMAIN` на `eolian` (1.3)                                                         |
| Gladnod отказывается вернуть назад      | Адрес дашборда не в списке: `EOLIAN_RETURN_ORIGINS` на `gladnod` (2.3)                       |
| Vane: Allow даёт ошибку                 | Не выполнена `npm run db:migrate:eolian-connect` в `vaneapp` (2.4)                           |
| Vane: Inbox «module not available»      | Модуль Inbox не открыт в админке Vane (2.4), так и задумано                                  |
| Сайт не открывается по `имя.eolian.fyi` | Нет wildcard DNS `*` (Proxied), проект `eolian-serve` не создан (1.2-1.3)                    |
| Форма сайта отвечает 403                | Сайт ещё не закреплён за владельцем (нужен клейм через `/claim`)                             |
| Через 48 часов сайт пропал              | Анонимный сайт не закрепили, так и задумано                                                  |
| Красная «Workers Builds» на ветке с PR  | Нормально для веток; смотрите зелёную «verify» и состояние `main`                            |

---

## 7. На будущее 🔜

- **Платежи**: Stripe или Paddle на чешскую s.r.o. (провайдер может запросить дополнительные
  проверки бенефициара, поэтому по ТЗ бета идёт без платежей).
- **Серверный ИИ-агент и платные тарифы** (этап 3): Cloudflare AI Gateway с лимитами трат; нужно
  решение по бюджету.
- **Eval-набор** (~50 типовых правок сайта через Claude, Cursor, GPT): доступ к моделям и бюджет.
- **Экспорт в git с историей** (сейчас экспорт отдаёт файлы живой версии в .tar без истории):
  когда появятся клиенты, которые просят.
- **Расширение Visora**, **Каталог коннекторов Claude / коннектор ChatGPT**: после стабилизации.
- **Покупка доменов через Cloudflare Registrar** и **динамика / сборка Astro/Eleventy** (v2).
- Идеи админки: рассылки по waitlist, удаление аккаунта из админки, экспорт CSV, админка на
  отдельном поддомене, алерты от Doctor.

Подробности по частям: `docs/core-architecture.md`, `docs/cms-deploy.md`, `docs/waitlist.md`,
`docs/site-doctor.md`, `docs/admin.md`, `docs/security-audit.md`.
