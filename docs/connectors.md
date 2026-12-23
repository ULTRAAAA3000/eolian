# Sites hosted elsewhere and connectors

## Sites hosted elsewhere

A "connected" site (`sites.external_url`) keeps its own hosting. Eolian holds no files for it, so
drafts, publishing and the members area are refused; booking, price estimates and contact forms
work as for a published site. The agent uses `site_connect`, the owner the "New site" panel. Both
give the code to paste: the block plus `/slot/widget.js` or `/quote/widget.js`.

## Where the connectors take part

| Moment                                | Google Calendar            | Telegram | Sheets |
| ------------------------------------- | -------------------------- | -------- | ------ |
| Visitor looks for a free time         | busy times are closed      |          |        |
| Booking confirmed, moved, cancelled   | event made, moved, removed | message  | row    |
| Price request, quote accepted/refused |                            | message  | row    |
| Contact form message                  |                            | message  | row    |
| Agent waits for approval to publish   |                            | message  |        |

They are listed on the dashboard's Connectors tab (not extensions): Google Calendar, Google Sheets,
Telegram, each connected once per account and then shown wherever it takes part (booking, quotes,
messages, publishing), set per site in the dashboard or by the agent
(`connectors_get`, `connectors_set`). Connecting and disconnecting is the owner's only.

One job (`lib/connectors/sync.ts`, every minute in `eolian-serve`) compares rows with a ledger of
what was sent, so a booking changed by any path is covered. A crash between sending and noting it
sends a message twice rather than losing it. Busy times are read every 5 minutes, and again when a
visitor looks and they are over a minute old. If Google does not answer, the last known times stay.

Scopes: Calendar asks for `calendar.freebusy` and `calendar.app.created`, Sheets for `drive.file`.

## Настройка (делает владелец Eolian)

Все значения задаются на **обоих** воркерах, `eolian` и `eolian-serve`, как **Secret** (обычные
переменные деплой может стереть). Без них вкладка Connectors показывает «Coming soon».

### Telegram (5 минут)

1. В Telegram открыть @BotFather, команда `/newbot`, имя «Eolian», username например `EolianAppBot`.
2. На обоих воркерах добавить `TELEGRAM_BOT_TOKEN` (дал BotFather) и `TELEGRAM_BOT_NAME` (username).
3. Всё. Вебхук сервис прописывает сам, когда пользователь нажимает «Link my Telegram».

### Google (15 минут, потом ждать проверку)

1. Google Cloud Console, тот же проект, где вход через Google: **APIs & Services → Library**,
   включить **Google Calendar API** и **Google Sheets API**.
2. **Credentials → ваш OAuth client → Authorized redirect URIs**, добавить оба адреса:
   `https://dash.eolian.app/dashboard/connectors/google-calendar/callback` и
   `https://dash.eolian.app/dashboard/connectors/google-sheets/callback`.
3. **OAuth consent screen**: добавить три scope из списка выше, статус **In production** (в режиме
   Testing доступ пропадает через 7 дней).
4. На `eolian`: `GOOGLE_CONNECTORS=on`. На `eolian-serve`: `GOOGLE_CONNECTORS=on`,
   `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`.
5. Подать приложение на проверку Google. До неё пользователи видят предупреждение «непроверенное
   приложение», а подключиться могут не больше 100 человек.

### Обязательно для обоих

На `eolian-serve` добавить `EXTENSIONS_SECRET` с **тем же значением**, что на `eolian`, и
`DASH_URL=https://dash.eolian.app`.

## Limits

- One run at a time (a lease in D1), at most 20 accounts, 30 items each and 100 in all; the next
  run carries on where it stopped.
- A send that fails is retried with a doubling pause (1 minute up to 6 hours) for about three days.
  A refusal of access or quota does not count against the item.
- Disconnecting keeps the choices and the record of what was sent, so connecting again doubles
  nothing. Deleting the site or the account removes them.
- Busy times are read up to 90 days ahead, from the main Google calendar only.
- Deleting a site does not remove its events or rows from the owner's Google account.
- Apple and Outlook calendars are not supported.
