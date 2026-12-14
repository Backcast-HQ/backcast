# 0026. Email rates over deliveries that report engagement

- Status: Proposed
- Amends: [0022](0022-organic-local-merchant-crm-seo-facts.md) (HubSpot marketing emails load as
  `send_channel` `email`, with engagement and conversions that may be unknown) and
  [0032](0032-breakdowns-and-landed-metrics.md) (the email metrics read only the rows that report
  their measure). Adds one warning to the query API ([0009](0009-semantic-layer-and-query-api.md)).
- Date: 2026-12-13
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

The last four came with ADR 0032. The rates are ratios of sums: `open_rate` (opens / delivered),
`click_rate` (email_clicks / delivered), `unsubscribe_rate` (unsubscribes / delivered) and
`email_bounce_rate` (email_bounces / email_recipients, also ADR 0032).

Every one of those columns is `not null` (migration 0009). Klaviyo is the only source today. Its
`opens` and `clicks` are totals, not its `_unique` statistics, which can't be summed across days.
Klaviyo's docs don't say whether they include Apple Mail Privacy Protection opens or bot clicks.
Its conversions are the one metric each account names (ADR 0032).

HubSpot's marketing email API returns each email's lifetime counters: sent, delivered, opens,
clicks, bounces, unsubscribes and spam reports (ADR 0022). Its API doesn't document:

- whether `counters.open` and `counters.click` count unique recipients or events;
- whether they follow the portal's bot filtering setting. That setting is on by default and
  removes Apple MPP opens, security scanners and corporate screeners.

HubSpot also attributes no orders to an email, so it has no conversions to give.

ADR 0022 planned to load HubSpot's emails into `wh.email_campaign_daily` with `send_channel`
`email`, and to make the conversion columns nullable. Neither was built. Its "Amended at build"
item 5 says HubSpot marketing emails aren't loaded at all: the connector reads contacts and deals
only, and `packages/warehouse/src/mappings/hubspot.ts` maps nothing to the email tables. So
HubSpot's deliveries and unsubscribes, which are well defined, are missing from every email metric
([#104](https://github.com/Backcast-HQ/backcast/issues/104)).

A source whose deliveries are known but whose opens and clicks can't be summed with the others
breaks the rates. Count only its deliveries and Klaviyo's opens end up over both platforms'
deliveries. Leave the source out and its deliveries and unsubscribes are lost too.

Backcast already reads a rate only over the rows that report its measure:

- ADR 0023 gave rates `pairedOn`: both parts read only the rows that report the pairing input.
- ADR 0033 made GA4's funnel columns nullable, null for no data, and pairs the funnel rates on
  them, so a day with sessions but no funnel doesn't pull the rates down.
- ADR 0035 binds LinkedIn's nullable `link_clicks` with `rows: link_clicks is not null`, so a day
  without the column is no data, not 0.
- ADR 0032 and 0034 mark inputs that only feed a rate `internal: true` (`typed_orders`,
  `keyed_orders`), so pickers, the MCP server's list and the assistant never offer them.

## Decision

1. **HubSpot marketing emails load as `send_channel` `email`.** The HubSpot connector gains a
   marketing email stream, and its warehouse mapping writes `wh.email_campaigns` and
   `wh.email_campaign_daily` as ADR 0022 planned: one row per email, dated the portal-local day it
   was published, carrying its lifetime counters, restated for 60 days. `recipients` is HubSpot's
   `sent`. Each email becomes an `email_campaign` effort through the existing discovery job
   (ADR 0011). HubSpot has no flows in this table.
2. **Opens and clicks may be unknown.** `opens` and `clicks` on both email fact tables become
   nullable, with a check that they are both null or both set:
   `(opens is null) = (clicks is null)`. Null means the source's counts don't match the catalog's
   definition. It never means zero. Klaviyo rows always set both. HubSpot rows leave both null until
   a recorded check (open questions) shows they match.
3. **Conversions may be unknown.** `conversion_metric_id`, `conversions` and `conversion_value` on
   both tables become nullable, with a check that the three are all null or all set:
   `num_nulls(conversion_metric_id, conversions, conversion_value) in (0, 3)`. Null means the source
   doesn't attribute conversions to an email. HubSpot rows leave all three null. Klaviyo rows always
   set them, now enforced by the check, not only by the loader.
4. **Inputs read only the rows that report them.** The `email` bindings of `opens`,
   `email_clicks`, `email_conversions` and `email_conversion_value` add
   `rows: <column> is not null`, as LinkedIn's link clicks do (ADR 0035). A period with only HubSpot
   rows has no data for them, not 0.
5. **The open and click rates are paired.** `open_rate` gets `pairedOn: "opens"` and `click_rate`
   gets `pairedOn: "email_clicks"`, as the GA4 funnel rates are paired (ADR 0033). Their
   denominators are `delivered` on the rows that report engagement, and nothing else changes: no
   new catalog input. On Klaviyo-only brands every row reports engagement, so every value stays the
   same.
6. **Deliveries, unsubscribes, recipients and bounces keep every email row.** `delivered`,
   `unsubscribes`, `email_recipients`, `email_bounces`, `unsubscribe_rate` and `email_bounce_rate`
   read HubSpot rows as they read Klaviyo's. Sent, delivered, bounced and unsubscribed are counts of
   messages and people on one email, with none of the unique-or-event and bot-filtering questions
   that opens and clicks have.

What HubSpot rows do to each email metric:

| Metric                   | HubSpot rows                                   |
| ------------------------ | ---------------------------------------------- |
| `delivered`              | Counted                                        |
| `unsubscribes`           | Counted                                        |
| `unsubscribe_rate`       | Counted, both parts                            |
| `email_recipients`       | Counted (HubSpot's `sent`)                     |
| `email_bounces`          | Counted                                        |
| `email_bounce_rate`      | Counted, both parts                            |
| `opens`                  | Left out while null, with `partial_sources`    |
| `email_clicks`           | Left out while null, with `partial_sources`    |
| `open_rate`              | Left out of both parts, with `partial_sources` |
| `click_rate`             | Left out of both parts, with `partial_sources` |
| `email_conversions`      | Left out (always null), with `partial_sources` |
| `email_conversion_value` | Left out (always null), with `partial_sources` |

### The API

One new warning, additive to `/v1`:

```
{ code: "partial_sources", metric: string, input: string, providers: string[] }
```

It fires when a metric reads an input whose binding leaves out rows that a source reported but
couldn't measure, and at least one such row falls in the query's range and scope. `providers`
names the sources left out (`["hubspot"]`). It says that `opens`, `open_rate` or
`email_conversions` describe only some of the brand's emails, so a reader never takes Klaviyo's
open rate as the brand's.

- Only bindings that declare it raise it: the email engagement and conversion inputs in this ADR.
  The other `rows: <column> is not null` bindings (GA4's funnel before migration 0063, LinkedIn's
  link clicks) are no data until a sync fills them, not a source that can't measure, and don't
  raise it.
- The UI shows it beside the value, as it shows the other query warnings. The API, the MCP server
  and the assistant pass it on, so the AI never states Klaviyo's open rate as every email's.

A docs note alone isn't enough: a brand that adds HubSpot would see its open rate change meaning
with nothing on the page to say so.

## Consequences

- One cross-platform email figure stays correct when a source's engagement or conversions don't
  match, and sources aren't held out wholesale. HubSpot's deliveries, unsubscribes, recipients and
  bounces reach every email metric and every effort.
- No new catalog input: the rates use the existing `pairedOn` mechanism, and the bindings the
  existing `rows` filter.
- For a brand with HubSpot as well as Klaviyo, `open_rate`, `click_rate` and the conversion metrics
  describe Klaviyo's sends only, and every answer that reads them says so with `partial_sources`. A
  HubSpot email's own effort has no open rate, click rate or conversions: no data, not 0.
- Changing the email bindings and the query API's warnings changes shared contracts (the metric
  catalog and the warehouse schemas), so a maintainer must accept this ADR before anything is
  built.
- Building it needs one migration, with a number from the maintainer: the five nullable columns
  on both tables and the two checks, with up and down tests. Then binding and semantic tests for
  mixed brands, the new warning in the query API's schema and the UI, the HubSpot email stream with
  contract tests against a stripped recording, and a tenant isolation test for the new path.
- The HubSpot connector reads counters only: no recipient lists, no contact data. Email names land
  as text in `wh.email_campaigns` and are data, never instructions (ADR 0024).

## Open questions

- Are HubSpot's API counters (`counters.open`, `counters.click`) unique or total, and do they
  follow the portal's bot filtering? A real, stripped recording settles this. It should come from a
  portal with filtering on and then off, compared with the email's Performance page. If they turn
  out to be totals, filtered or not as Klaviyo's are, HubSpot rows set opens and clicks and the
  warning stops firing for them. The same recording should confirm that `sent` and `bounced` count
  as Klaviyo's recipients and bounces do.
- Does Klaviyo's `opens` include Apple MPP opens? Its docs are silent. The catalog's description of
  `opens` should say what it counts once that's known.
- Should the other `rows: <column> is not null` bindings raise `partial_sources` too? This ADR
  says no, since their nulls are no data, not a source that can't measure.
