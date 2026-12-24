# Omnisend connector

Reads a brand's email, SMS and push campaigns and automations from Omnisend's API, version
2026-03-15 (https://api-docs.omnisend.com/reference/overview). Built to ADR 0026's precedent for a
second email source: daily totals per campaign or automation and channel, landed in
`wh.email_campaign_daily` and `wh.email_flow_daily` with names in `wh.email_campaigns` and
`wh.email_flows`. Omnisend is its own source (ADR 0042); nothing here is added to Klaviyo's or
HubSpot's figures.

## Connecting

A login is a brand's API key, sent as `Authorization: Omnisend-API-Key <key>` with
`Omnisend-Version: 2026-03-15`. A key belongs to one brand, so `listAccounts` returns the brand from
`GET /api/brands/current`, and the connection's config is its `brandId`. The key names no person, so
the core fingerprints it (ADR 0010). `check`, and every read, fetch the brand and fail if the key now
belongs to another one.

The connection takes the brand's reporting zone (`timeZone: null`): Omnisend's reports bucket days
by the offset a query's range is written in, so they're asked in the brand's zone. Values are in
the Omnisend brand's `currency`.

## Streams

| Stream             | Grain | Table                  | Key                       | Window  | Backfill |
| ------------------ | ----- | ---------------------- | ------------------------- | ------- | -------- |
| `campaign_daily`   | day   | `email_campaign_daily` | campaignId, sendChannel   | 60 days | 365 days |
| `automation_daily` | day   | `email_flow_daily`     | automationId, sendChannel | 60 days | 365 days |

Both read `POST /api/analytics/reports` with the `timestamp` (day), `marketingActivityID` and
`messageChannel` dimensions, filtered by `marketingActivityType` (`Campaign` or `Automation`). The
Reports API groups every open, click and order under the day the message was sent, as Omnisend's
own reports do (its Statistics API groups by the day each event happened instead, and isn't used).

| Column                 | Omnisend metric                         |
| ---------------------- | --------------------------------------- |
| `recipients`           | `sent`                                  |
| `bounced`              | `failed` (bounces and other failures)   |
| `delivered`            | `sent` less `failed`: Omnisend has none |
| `opens`                | `opened` (total, not unique)            |
| `clicks`               | `clicked` (total, not unique)           |
| `unsubscribes`         | `unsubscribedUnique`: the only one      |
| `conversions`          | `attributedOrders`                      |
| `conversion_value`     | `attributedRevenue`                     |
| `conversion_metric_id` | always `omnisend_attributed_order`      |

`send_channel` is `email`, `sms` or `mobile_push`, named as Klaviyo's are. A day with nothing sent
has no row.

### Days

A query's range must keep one offset, so a window splits where the brand zone's offset changes, and
into ranges of at most 30 days (Omnisend allows 60 at day granularity). Each range starts at its
first day's real local midnight and ends at the real local midnight after its last day, written in
the range's offset: a 23-hour day ends at 23:00, and a 25-hour day runs to 01:00 the next day, a
bucket Omnisend dates the next day and the connector folds back. So every brand day is exact. A
range never reaches past now.

### Budget

Omnisend's reports allow 10 requests a minute and 55 a day per brand. Each read asks up to four
ranges in one request, so a 60-day window or a 30-day backfill chunk costs one request. Each stream
runs at most every 6 hours (`everyHours`), about 8 requests a day for both, and a new connection's
365-day backfill costs about 26 more. A 429 that asks to wait more than 10 minutes is the daily
allowance: the stream waits for it (`QuotaExhaustedError`); a shorter one is retried. The client
declares 10 requests a minute for every call, shared by each connection to the brand.

Names come from `GET /api/campaigns` and `GET /api/automations` (`view=summary`, 250 a page, newest
first), read only when the window has sends, and only until every id in it is named. A deleted
campaign keeps its sends with an empty name.

## Tests

The fixtures are built from Omnisend's public reference, not recorded: see
`test/fixtures/README.md` for what they assume.
