# Omnisend fixtures

`recordings.json` is **built from Omnisend's public API reference**
(https://api-docs.omnisend.com/reference/overview, read December 2026), not recorded from a live
account: no Omnisend key was available when the connector was written. Every id, name and figure is
made up: the brand `000000000000000000000b01` "Example Store", in `America/Denver` with `USD`, and the
made-up key `0000demo0omnisend0key00000000000`. A short generator script kept outside the repo built
it; edit the JSON directly for small changes.

It holds:

- the brand, as `GET /api/brands/current` answers it;
- 112 campaigns, newest first, alternately email and SMS with a push now and then, plus a draft;
  campaign 9 went out and was then deleted, so its sends have no listed name;
- three automations: a welcome series (email, daily), an abandoned cart (email and SMS, every third
  day) and a browse reminder (push, weekly);
- 864 sends from 2025-11-20 to 2026-12-20, each with the instant it went out and its `sent`,
  `failed`, `opened`, `clicked`, `unsubscribedUnique`, `attributedOrders` and `attributedRevenue`.
  Automation sends alternate between 06:30 UTC, either side of Mountain midnight through the year,
  and 21:00 UTC, with one at 23:30 local on each day the offset changes (2026-03-08 and 2026-11-01).

`test/replay.ts` answers the connector's requests as Omnisend's server would by the reference: it
buckets each send by the day its instant falls on at the offset the query's range is written in,
and checks the documented limits (four queries, one offset per range, 60 days at day granularity,
two dimensions besides `timestamp`).

## What the reference leaves open, and these fixtures assume

A recording from a real brand must confirm each of these:

1. A report row's `timestamp` at day granularity is the bare date (`2026-02-01`), as the reference's
   example shows, and the day buckets follow the offset of the range's `from` and `to` (the
   reference says the offset "determines how data is bucketed").
2. A range's `to` may fall off midnight (23:00 or 01:00 on a day the offset changes), and a `to`
   at the current time is accepted.
3. `marketingActivityType` filters a report with `in`, and `marketingActivityID` with
   `messageChannel` are allowed together beside `timestamp` (two non-timestamp dimensions).
4. Counts come as whole numbers and `attributedRevenue` as a number in the brand's `currency`.
5. `failed` counts bounces and every other failed delivery, so `sent` less `failed` is what was
   delivered, for SMS and push as for email. Omnisend has no `delivered` metric.
6. `opened` and `clicked` are totals and follow Omnisend's own filtering of automated (bot) opens
   and clicks, whatever that is; the reference doesn't say.
7. A 429 says how long to wait, in `Retry-After` or the body's `retryAfter`, and a long wait means
   the 55-a-day allowance is spent.
8. A campaign's `marketingActivityID` in reports is its `id` from `GET /api/campaigns`, and an
   automation's its `id` from `GET /api/automations`.
9. The `GET /api/campaigns` and `/api/automations` lists accept `view=summary`, `limit=250` and an
   `after` cursor, with `paging.hasMore` and `paging.cursors.after`.
10. An API key made with custom access answers 403 for what it can't read.
