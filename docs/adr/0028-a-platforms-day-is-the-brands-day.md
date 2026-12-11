# 0028. A platform's day is the brand's day

- Status: Accepted
- Amends: [0002](0002-warehouse.md) and [0004](0004-core-data-model.md): a connection whose
  account reports days in another zone than the brand's is no longer flagged on every query. Its
  days are read as the brand's days, and the difference is said once, where the connection is
  chosen and listed, and in the docs.
- Date: 2026-12-11

## Context

A brand has one reporting time zone (ADR 0004). Every daily fact keeps the zone its source
counted the day in, `source_tz` (ADR 0002), and nothing converts a platform's day into another
zone. When a query reads a connection whose `source_tz` isn't the brand's, the semantic layer
returns a `time_zone_mismatch` warning, and the Overview and reports show it on every load: "A
connection reports its days in America/Los Angeles, not America/Denver, so its days may be a few
hours off." The most common cause is Search Console, whose days are always Pacific time, so a
brand anywhere else sees the sentence on every page. The maintainer called the warning
unacceptable and asked whether everything should be stored in UTC and converted on the way out.

### Why the data can't all be converted

Converting needs to know when something happened. Two kinds of source exist:

- **Sources that give timestamps.** Shopify orders and sales, and HubSpot deals: each record has
  the instant it happened. Backcast already keeps the instant (`happened_at`, `timestamptz`, which
  is UTC underneath) and computes `report_date` in the brand's zone, so these are exact. HubSpot's
  contacts are counted per day from their timestamps, in the connection's zone, which is set to
  the brand's when it's connected (ADR 0022), so they're on the brand's days too.
- **Sources that give only daily totals.** Google Ads, Meta, TikTok, LinkedIn, Choozle, GA4,
  Search Console, Merchant Center and Klaviyo's reports. The platform has already added up each
  day in its own zone and returns one number per day. A Los Angeles day starts at 1 a.m. in
  Denver, so it covers parts of two Denver days. With only the total, there's no way to know how
  much of it belongs to which.

Storing in UTC doesn't help the second kind. UTC is just another zone: a platform's daily total
stays a total over the platform's own day, whatever label it's stored under, and a UTC day is
wrong for every brand that isn't in UTC.

### What each platform offers

- **Hourly data.** Google Ads (`segments.hour`), Meta (the
  `hourly_stats_aggregated_by_advertiser_time_zone` breakdown), TikTok and GA4 (`dateHour`) can
  return hours in the account's zone, which could be re-added into the brand's days. Search
  Console's hourly data covers only the last few days, so history can't be rebuilt from it.
  LinkedIn reports days in UTC only.
- **A zone setting.** A GA4 property's time zone can be changed in GA4's admin and applies from then
  on. A Google Ads account's zone is fixed when the account is made. Search Console's can't be set.
  Other platforms set it per ad account, with their own rules on changing it.

### What Signal does

Signal reads every platform's day as the day, with no warning anywhere. Shopify and HubSpot
records are bucketed into the shop's or portal's zone, and "today" is one agency zone.

## Options

1. **Convert exactly wherever timestamps exist.** Already done for Shopify and HubSpot.
   Right, but it covers only record sources.
2. **Re-bucket from hourly data where a platform offers it.** Exact in principle, with real costs:
   - A brand's numbers would no longer match the platform's own screens or its invoices, by day or
     by month. Agencies check spend against Google Ads and Meta, and a month total that differs at
     the edges by a few hours' spend reads as a Backcast error.
   - 24 times the rows and API calls on every sync and backfill, against platform quotas.
   - Unique counts (reach, users) can't be added across hours, any more than across days.
   - Zones with half-hour offsets (India, parts of Australia) still split an hour.
   - Search Console and LinkedIn still couldn't be converted, so the warning would remain for them.
3. **Treat a platform's day as the brand's day, and say so once.** What Signal does, and what
   every agency's spreadsheet does. Numbers match the platform's own screens and invoices. The
   difference is shown on the connection, not on every chart.
4. **Ask at connect time to match the account's zone.** Helps where the zone can still be
   changed (GA4) and when a login sees several accounts. Can't fix Search Console, Google Ads or
   LinkedIn.

## Decision

Options 1, 3 and 4 together. Hourly re-bucketing (option 2) is not built.

- **Timestamps are converted exactly.** A source that gives an instant per record is a `record`
  stream with a `timestampColumn`, and its reporting day is computed from the instant in the
  brand's zone (ADR 0002, unchanged). New connectors that can give instants do so.
- **A platform's daily total counts on the same date in the brand's calendar.** Google Ads'
  December 3 is the brand's December 3. `source_tz` stays on every daily fact, so what each day
  means is never lost, and option 2 stays possible later without a schema change.
- **No warning on queries.** The semantic layer stops returning `time_zone_mismatch`, and the
  code is removed from the query API's warning schema (`/v1` isn't published yet, so this isn't a
  breaking change). Dashboards, reports, exports, the AI assistant and MCP no longer mention it.
- **Said once, where it's chosen and where it's listed.**
  - The account picker at connect time marks each account the platform lists with a zone that
    isn't the brand's, so a login with several accounts leads to the right one.
  - The connections list marks a connection whose zone isn't the brand's, with one line: "The
    platform counts its days in America/Los Angeles. Each one counts as the brand's day of the
    same date." For GA4, whose property list carries no zone, that row adds that the property's
    zone can be changed in GA4's admin.
  - One docs page, "Time zones", explains the rule, the sources that are exact, and why
    platform days can't be moved. Each connector page links to it instead of saying Backcast
    converts.

### Shared contracts

This decision changes no shared contract. The warehouse schemas keep `source_tz`, `happened_at`
and `report_date` as they are; the connector SDK and the metric catalog don't change. Any later step
that would (an opt-in to hourly data, below) needs its own ADR the maintainer accepts.

## Consequences

- No time zone sentence on the Overview or in any report.
- Numbers match each platform's own screens and invoices, day by day and month by month.
- Where an account's zone differs from the brand's, a day's ad spend and that day's Shopify orders
  cover windows a few hours apart. Across a week or a month that difference is small, and it's
  documented once, not repeated on every chart.
- The difference is visible where people can act on it: picking an account, or changing a GA4
  property's zone.

## Open questions

- Klaviyo's reports take a timeframe with an offset. If its daily series follow the offset asked
  for, Klaviyo could be read in the brand's zone the way HubSpot is. That needs checking against a
  recorded response first.
- Should a connection be able to opt in to hourly re-bucketing later, for a brand that wants its
  ad days exactly in its own zone and accepts that the numbers won't match the platform's screens?
