# 0026. HubSpot's marketing emails as their own source

- Status: Accepted (2026-12-14)
- Amends: [0022](0022-organic-local-merchant-crm-seo-facts.md) (HubSpot marketing emails load into
  the email tables as `send_channel` `email`, with conversions that may be unknown).
- Requires: [0042](0042-never-blend-sources.md) (every metric reads one source).
- Date: 2026-12-13; revised 2026-12-14 for ADR 0042
- Issue: [#104](https://github.com/Backcast-HQ/backcast/issues/104)

## Context

The catalog's email inputs read `wh.email_campaign_daily` and `wh.email_flow_daily`, summed over
both tables, on rows with `send_channel = 'email'` (`packages/semantic/src/bindings.ts`, `email`):

| Input                    | Column             |
| ------------------------ | ------------------ |
| `delivered`              | `delivered`        |
| `opens`                  | `opens`            |
| `email_clicks`           | `clicks`           |
| `unsubscribes`           | `unsubscribes`     |
| `email_recipients`       | `recipients`       |
| `email_bounces`          | `bounced`          |
| `email_conversions`      | `conversions`      |
| `email_conversion_value` | `conversion_value` |

The rates are ratios of sums: `open_rate` (opens / delivered), `click_rate` (email_clicks /
delivered), `unsubscribe_rate` (unsubscribes / delivered) and `email_bounce_rate` (email_bounces /
email_recipients, ADR 0032).

Every one of those columns is `not null` (migration 0009). Klaviyo is the only source today. Its
`opens` and `clicks` are totals, not its `_unique` statistics, which can't be summed across days.
Its conversions are the one metric each account names (ADR 0032).

HubSpot's marketing email API returns each email's lifetime counters: sent, delivered, opens,
clicks, bounces, unsubscribes and spam reports (ADR 0022). Its API doesn't document whether
`counters.open` and `counters.click` count unique recipients or events, or whether they follow the
portal's bot filtering setting. HubSpot also attributes no orders to an email, so it has no
conversions to give.

ADR 0022 planned to load HubSpot's emails into `wh.email_campaign_daily` and to make the conversion
columns nullable. Neither was built: the connector reads contacts and deals only, and
`packages/warehouse/src/mappings/hubspot.ts` maps nothing to the email tables
([#104](https://github.com/Backcast-HQ/backcast/issues/104)).

The first version of this ADR added HubSpot's rows to Klaviyo's in every email metric. Because
HubSpot's opens and clicks might not count what Klaviyo's do, it left them null, paired the rates
on the rows that report engagement, and added a `partial_sources` warning. ADR 0042 removes the
reason for all of that: Backcast never adds two sources together, so HubSpot's opens are only ever
read as HubSpot's.

## Decision

1. **HubSpot marketing emails load as `send_channel` `email`.** The HubSpot connector gains a
   marketing email stream, and its warehouse mapping writes `wh.email_campaigns` and
   `wh.email_campaign_daily` as ADR 0022 planned: one row per email, dated the portal-local day it
   was published, carrying its lifetime counters, restated for 60 days. `recipients` is HubSpot's
   `sent`, `opens` its `open`, `clicks` its `click`. Each email becomes an `email_campaign` effort
   through the existing discovery job (ADR 0011). HubSpot has no flows in this table.
2. **HubSpot is its own source.** Every email input and rate has a HubSpot source beside
   Klaviyo's (ADR 0042): `delivered@hubspot`, `opens@hubspot`, `open_rate@hubspot` and so on. Its
   rows are never read into Klaviyo's, and Klaviyo's never into its.
3. **Conversions may be unknown.** `conversion_metric_id`, `conversions` and `conversion_value` on
   both tables become nullable, with a check that the three are all null or all set:
   `num_nulls(conversion_metric_id, conversions, conversion_value) in (0, 3)`. Null means the source
   doesn't attribute conversions to an email. HubSpot rows leave all three null, so
   `email_conversions` and `email_conversion_value` have no HubSpot source: a query for
   `email_conversions@hubspot` answers null with `unbound_metric`, saying HubSpot doesn't attribute
   orders to emails. Klaviyo rows always set them, now enforced by the check, not only by the
   loader.
4. **Each source counts its own way, and the docs say how.** The catalog's description of `opens`
   and `email_clicks` says they're each platform's own count, as video views already are
   (ADR 0035). The connector docs say what Klaviyo's and HubSpot's count.
5. **A team that wants every email in one number blends them.** A blend of `delivered@klaviyo`
   and `delivered@hubspot`, or an open rate over both, is the team's to build in the Fields area
   (ADR 0042). The ready-made email blends are offered only to a brand with both sources. The
   blend editor notes that the two platforms may count opens and clicks differently.

What a brand with both sources sees:

| Metric                    | Klaviyo source | HubSpot source                 |
| ------------------------- | -------------- | ------------------------------ |
| `delivered`               | Yes            | Yes                            |
| `unsubscribes`            | Yes            | Yes                            |
| `unsubscribe_rate`        | Yes            | Yes                            |
| `email_recipients`        | Yes            | Yes (HubSpot's `sent`)         |
| `email_bounces`           | Yes            | Yes                            |
| `email_bounce_rate`       | Yes            | Yes                            |
| `opens`, `email_clicks`   | Yes            | Yes, HubSpot's own counts      |
| `open_rate`, `click_rate` | Yes            | Yes, over HubSpot's deliveries |
| `email_conversions`       | Yes            | No: unbound                    |
| `email_conversion_value`  | Yes            | No: unbound                    |

### The API

Nothing new beyond ADR 0042's sourced keys. No new warning: there's no mixed figure to warn about.

## Consequences

- HubSpot's emails reach every email metric that HubSpot can measure, under its own name, and
  each HubSpot email's effort has its own deliveries, opens and rates.
- Klaviyo's figures never change meaning when a brand adds HubSpot.
- Much less than the first version: no nullable opens and clicks, no pairing, no
  `partial_sources` warning.
- It builds after ADR 0042's first step (sources on bindings). Before that, HubSpot's rows would
  land in the email metrics with no source and be added to Klaviyo's.
- Changing the email tables changes the warehouse schemas, a shared contract. The maintainer
  accepted this ADR with ADR 0042 on 2026-12-14.
- Building it needs one migration, with a number from the maintainer: the three nullable
  conversion columns on both tables and the check, with up and down tests. Then the HubSpot email
  stream with contract tests against a stripped recording, binding and semantic tests for a brand
  with both sources, and a tenant isolation test for the new path.
- The HubSpot connector reads counters only: no recipient lists, no contact data. Email names land
  as text in `wh.email_campaigns` and are data, never instructions (ADR 0024).

## Amended at build

1. **Migration 0101** makes `conversion_metric_id`, `conversions` and `conversion_value` nullable on
   `wh.email_campaign_daily` and `wh.email_flow_daily`, with the all-or-none check as
   `<table>_conversions_known`. Its down deletes the rows with null conversions (HubSpot's) before
   making the columns required again.
2. **Days are the brand's, not the portal's.** An email is dated the day it was published in the
   connection's zone, which a HubSpot connection takes from the brand (ADR 0022, amended at build,
   item 3), as contacts and deals are.
3. **Conversions are narrowed by source, not left unbound.** The conversion bindings name Klaviyo
   as their only source (`sources` on the binding, as ADR 0035's columns do), so
   `email_conversions@hubspot` is refused as a key with no such source ("it has klaviyo"), rather
   than answering null with `unbound_metric`. Either way HubSpot never answers a conversion; this
   is the existing path for a column only some sources fill. The metric reference now honors a
   binding's `sources` too, which also corrects the sources it listed for ADR 0035's ad columns.
4. **The catalog's description of `opens` and `email_clicks`.** The catalog has no description
   field, so what each platform counts is said on the connector docs pages (HubSpot's says its
   counts are its own and undocumented), not in the catalog.
5. **The fixture is assumed.** No HubSpot portal with Marketing Hub was available, so the contract
   test's marketing email responses are built from HubSpot's documented shape and listed as
   assumed in the connector's `test/fixtures/README.md`. The open question below still stands.
6. **No new blend offers.** Decision 5's ready-made email blends for a brand with both sources
   aren't built here; a team builds the blend in Fields.
7. **Mailchimp is a third email source, the same way.** The Mailchimp connector
   ([#340](https://github.com/Backcast-HQ/backcast/issues/340)) loads each email campaign into
   `wh.email_campaigns` and `wh.email_campaign_daily` as `send_channel` `email`, under its own
   source (`delivered@mailchimp`, `open_rate@mailchimp` and so on), never added to Klaviyo's or
   HubSpot's. No table, column or catalog metric changes.
   - **Days.** Mailchimp's API reports a campaign only as lifetime totals (`GET /reports`; its
     `timeseries` is the first 24 hours by the hour), so, as decision 1 does for HubSpot, a
     campaign is one row on the brand day of its `send_time`, carrying its lifetime counts,
     restated for 60 days. No per-day split is made up. The connection takes the brand's zone, as
     HubSpot's does.
   - **Counts.** `recipients` is `emails_sent`; `bounced` is hard plus soft bounces plus syntax
     errors; `delivered` is `emails_sent` less `bounced`, Mailchimp's "successful deliveries", which
     its own rates divide by; `opens` and `clicks` are `opens_total` and `clicks_total` (totals,
     proxy opens included); `unsubscribes` is `unsubscribed`.
   - **Conversions.** With a store connected to the Mailchimp account, `conversions` is the report's
     `ecommerce.total_orders` and `conversion_value` its `total_spent` (order totals, nothing taken
     off) in its `currency_code`, with `conversion_metric_id` `mailchimp_ecommerce_orders`. With no
     store, the three are null: Mailchimp can't attribute an order. The conversion bindings now
     name Klaviyo and Mailchimp as their sources; HubSpot still has none.
   - **Left out.** RSS campaigns and automation emails (`type` `rss`, `automation`, `auto`): their
     reports are lifetime totals over many sends with no one day. Classic automations
     (`/automations/{id}/emails`) give only lifetime `report_summary` counts with no deliveries,
     bounces or unsubscribes, and customer journeys have no report in the API at all, so
     `wh.email_flow_daily` gets no Mailchimp rows. Mailchimp's SMS campaigns have no report either.
     The per-recipient `email-activity` report could date opens and clicks by day, but it is
     recipient-level data (email addresses) at one request per campaign page, and sends and
     bounces would still sit on the send day, so it isn't used.
   - **The fixture is assumed.** As item 5, no Mailchimp account was available: the contract tests
     run on responses built from Mailchimp's documented shapes, and
     `packages/connectors/mailchimp/test/fixtures/README.md` lists what a recording must confirm.
   - **Connecting.** Mailchimp connects by pasting an API key (it names its data center, such as
     `-us21`), labeled Beta. Mailchimp's OAuth 2 sign-in isn't offered: a Mailchimp workspace app
     needs a new platform app kind, which the `platform_apps` kind constraint would have to allow
     through a migration.
8. **Omnisend is a fourth email source, the same way** ([#339](https://github.com/Backcast-HQ/backcast/issues/339)).
   Its campaigns land in `wh.email_campaigns` and `wh.email_campaign_daily`, its automations in
   `wh.email_flows` and `wh.email_flow_daily`, by `send_channel` `email`, `sms` or `mobile_push`,
   and every email input and rate has an `omnisend` source beside Klaviyo's, HubSpot's and Mailchimp's, never
   added to them. No migration, column or catalog metric was added.
   - **Days.** Omnisend's Reports API (`POST /api/analytics/reports`, version 2026-03-15) returns
     daily totals per campaign or automation and channel, grouped by the day each message was sent,
     as Omnisend's own reports are. So every day is Omnisend's own daily figure, never a lifetime
     total spread over days. It buckets days by the offset a query's range is written in, so the
     connection takes the brand's zone (as HubSpot's does), and each range is written in the brand
     zone's offset, split where that offset changes. The day the offset changes ends its range at
     the day's real end written in the range's offset (23:00 on a 23-hour day, 01:00 the next day on
     a 25-hour one, an extra bucket folded back into the day), so every brand day is exact. Late
     opens and orders land on the send day, re-read for 60 days.
   - **Delivered is derived.** Omnisend has no delivered metric: `recipients` is its `sent`,
     `bounced` its `failed` (bounces and other failed deliveries), and `delivered` is sent less
     failed. Opens and clicks are its totals; unsubscribes are `unsubscribedUnique`, the only
     unsubscribe count it gives.
   - **Conversions are known.** Omnisend attributes orders to messages, so its rows set all three
     conversion columns: `attributedOrders`, `attributedRevenue` in the Omnisend brand's currency,
     and the fixed `conversion_metric_id` `omnisend_attributed_order`. The conversion bindings'
     `sources` now name `klaviyo` and `omnisend`; `email_conversions@hubspot` is still refused.
   - **Assumed fixture.** No Omnisend account was available, so the connector's contract tests use
     fixtures built from Omnisend's public reference, listed as assumed in its
     `test/fixtures/README.md`, and Omnisend is in beta until a real account confirms them.

## Open questions

- **What do HubSpot's opens and clicks count?** Unique recipients or events, and with the portal's
  bot filtering or without. It no longer decides whether they can be added to Klaviyo's, but the
  docs must say, and if they're unique counts they may be a different metric (`unique_opens`)
  rather than `opens@hubspot`. A stripped recording from a portal with filtering on and then off,
  compared with the email's Performance page, settles it. The same recording should confirm that
  `sent` and `bounced` count as Klaviyo's recipients and bounces do.
- Does Klaviyo's `opens` include Apple Mail Privacy Protection opens? Its docs are silent. The
  connector docs should say once that's known.
