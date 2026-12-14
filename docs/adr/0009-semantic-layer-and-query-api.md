# 0009. Semantic layer bindings and the query API

- Status: Accepted
- Amended by: [0012](0012-brand-not-client.md): the client is a brand, and a target shown
  beyond the team is `shared`.
- Amended by: [0013](0013-leads-are-chosen-key-events.md): `leads` is the brand's chosen GA4 key events.
- Amended by: [0016](0016-purchases-are-chosen-conversion-actions.md): attributed `orders` and
  `revenue` are the brand's chosen conversion actions.
- Amended by: [0014](0014-custom-dimensions.md): a query can group or filter campaign-level
  metrics by one custom dimension.
- Amended by: [0015](0015-custom-data.md): `custom.<key>` metrics read mapped sheet columns.
- Amended by: [0019](0019-reports-and-the-report-builder.md): built-in breakdowns by `platform`
  and `campaign_name`, and `filter` may be a list of filters that must all match.
- Amended: 2026-12-10, [comparing whole calendar months](#amendment-comparing-whole-calendar-months-2026-12-10).
- Date: 2026-12-07

## Context

The metric catalog (`packages/semantic`) defines each metric once, as inputs (counts and amounts)
and rates built from them. The `wh` schema (ADR 0002) holds typed facts per platform. Nothing yet
says which `wh` column feeds which catalog input, how a client's rows are picked, or what the
query API takes and returns. The Overview, targets and pacing, exports, MCP and the AI assistant
all read through this layer, so it has to be settled once.

ADR 0002 already fixes the rules this layer applies: each input binds to exactly one totals table
per provider and never sums a re-cut with its totals; conversions are always filtered by type;
amounts are converted per row on the row's date before summing; rates are ratios of sums; no rows
means no data; only complete periods are reported. ADR 0004 gives each client a reporting time
zone and currency, set by the tenant, never inferred from a connection.

The query API is Backcast's own (CLAUDE.md). Once `/v1` is published it only gets additive changes,
so its shape needs to be right before the first caller.

## Decision

### Bindings

A binding maps one catalog input to one `wh` table, one measure expression and the filter that
picks the right rows. Bindings are code in `packages/semantic`, reviewed like the catalog. Bindings
for the tables that exist today:

| Input                                                | Table                                       | Measure                                                  | Filter                                                                                                                                                                                                                                                      |
| ---------------------------------------------------- | ------------------------------------------- | -------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `impressions`, `clicks`, `spend`                     | `ad_campaign_daily`                         | same-named column                                        | none                                                                                                                                                                                                                                                        |
| `leads`                                              | `ad_conversion_action_daily`                | `conversions`                                            | `action_category` in the client's lead categories                                                                                                                                                                                                           |
| `orders` (attributed)                                | `ad_conversion_action_daily`                | `conversions`                                            | `action_category = 'PURCHASE'`, primary actions only                                                                                                                                                                                                        |
| `revenue` (attributed)                               | `ad_conversion_action_daily`                | `conversions_value`                                      | `action_category = 'PURCHASE'`, primary actions only                                                                                                                                                                                                        |
| `orders` (whole store)                               | `shopify_orders`                            | `count(*)`                                               | every loaded order, canceled included (ADR 0002)                                                                                                                                                                                                            |
| `revenue` (whole store, net basis)                   | `shopify_sales`                             | `total_amount - total_tax`                               | product and adjustment lines (net sales: discounts, returns and return adjustments net)                                                                                                                                                                     |
| `revenue` (whole store, gross basis), `gross_sales`  | `shopify_sales`                             | `total_amount - total_tax + total_discount_before_taxes` | product lines from orders and order edits                                                                                                                                                                                                                   |
| `discounts`                                          | `shopify_sales`                             | `-total_discount_before_taxes`                           | product lines from orders and order edits                                                                                                                                                                                                                   |
| `returns`                                            | `shopify_sales`                             | `total_amount - total_tax`                               | product and adjustment lines from every other action: returns, refunds without a return, and any action Shopify adds later. A returned line counts after its discount; to be checked against a live store's sales report. Gross + discounts + returns = net |
| `sessions`, `page_views`                             | `web_sessions_daily`                        | `sessions`, `screen_page_views`                          | none                                                                                                                                                                                                                                                        |
| `organic_sessions`                                   | `web_sessions_daily`                        | `sessions`                                               | `channel_group = 'Organic Search'`                                                                                                                                                                                                                          |
| `organic_conversions`                                | `web_key_event_daily`                       | `key_events`                                             | `channel_group = 'Organic Search'` and the client's key events                                                                                                                                                                                              |
| `search_impressions`, `search_clicks`                | `search_device_daily`                       | `impressions`, `clicks`                                  | none (the capped query table is never a total)                                                                                                                                                                                                              |
| `delivered`, `opens`, `email_clicks`, `unsubscribes` | `email_campaign_daily` + `email_flow_daily` | same-named column (`clicks`)                             | `send_channel = 'email'`; the two tables are disjoint and add                                                                                                                                                                                               |

Inputs with no table yet (`keywords_top_10`, `keywords_top_3`, `reach`, `engagements`,
`followers_gained`) are unbound. A query for one returns null with an `unbound_metric` warning,
never zero. A binding test fails if a catalog input is neither bound nor listed as unbound, so a
new metric can't silently read nothing.

Conversion inputs (`leads`, attributed `orders` and `revenue`) read the conversion re-cut, because
conversions are always filtered by type and only the re-cut has the type. This is the one planned
exception to ADR 0002's rule that a total never reads a re-cut, and it holds only while the re-cut
counts each conversion once. Google's re-cut does not yet: it stores `all_conversions`, which adds
secondary actions that the campaign totals leave out, so a purchase tracked by the Ads tag and
again by a GA4 import counts twice. Until the Google stream carries primary conversions per action
(`metrics.conversions` segmented by action), the conversion inputs stay unbound.

**No data or zero.** "No rows means no data" is decided per source, not per filtered input. Each
binding names the table that says whether its source reported a day: the binding's own table for a
filter on it (organic sessions, email), the provider's totals table for a re-cut (a day of ad
spend with no lead rows is 0 leads, not missing). A day the source reported with no matching rows
is 0.

`revenue` and `orders` take a revenue scope (`whole_store` or `attributed`, already in the
catalog). The default is `whole_store`; a rate built from them (ROAS, AOV, cost per order) uses
the same scope for numerator and denominator. Each ad platform credits itself, so attributed
values from two providers overlap: an attributed value built from more than one provider carries
an `attribution_overlap` warning, and breakdowns by provider are the honest view.

Whole-store AOV and cost per order divide revenue by `orders`, which counts every order,
canceled ones included, while net sales takes cancellations off. Whatever revenue definition is
chosen, AOV is that revenue over all orders, and the definition is tested.

### Picking rows

- A query is for one client. Its rows come from that client's connections with `in_reports` set,
  every account of a provider summed (ADR 0002), inside `withWorkspace` so RLS applies.
- A day is the client's reporting day. Shopify facts use `report_date`, which is exact. Platform
  facts use their own `date` as reported; where a connection's `source_tz` differs from the
  client's reporting zone, its day counts as the client's day of the same date, with no
  warning (ADR 0028). Nothing shifts a platform's day.
- "Today", complete periods and pacing use the client's reporting zone. Completeness comes from
  sync runs, not fact rows (a paused account has no rows and is still complete): a day is complete
  when every bound stream's last successful run covered it, after the stream's reporting lag. A
  query reaching past that answers through the last complete day and says so in
  `complete_through`; no row's `to` is later than it, and `compare_rows` are cut to the same
  number of days, so a half month is never compared with a whole one.
- Amounts are converted to the client's reporting currency per row, on the row's date, from
  `wh.fx_rates`, before summing. The same currency converts at 1. Otherwise the rate is the
  direct pair, the inverse of the reverse pair, or a cross rate through a base both currencies
  have that day (ECB rates are all EUR-based). Only when none exists is the rate missing: then the
  whole value is null with a `missing_fx_rate` warning, because a partly converted sum is never
  returned.

### The query API

`POST /v1/query`, authenticated by an API key (ADR 0004 `api_keys`; a client-scoped key can only
name its client). Request and response are Zod schemas in `packages/core`; the OpenAPI spec, SDKs
and MCP tools are generated from them.

```jsonc
// request
{
  "client_id": "…",
  "metrics": ["spend", "roas"],
  "from": "2026-11-01",            // inclusive, reporting days
  "to": "2026-11-30",              // inclusive
  "granularity": "total",          // day | week | month | total; weeks start Monday
  "revenue_scope": "whole_store",  // optional
  "compare": "previous_period"     // optional: previous_period | previous_year (see the amendment)
}
// response
{
  "rows": [{ "from": "2026-11-01", "to": "2026-11-30", "values": { "spend": "1234.50", "roas": "3.2" } }],
  "compare_rows": [ … ],           // present when compare is set, same shape
  "meta": {
    "currency": "USD",
    "time_zone": "America/New_York",
    "complete_through": "2026-11-30",
    "warnings": [{ "code": "missing_fx_rate", "currency": "EUR", "date": "2026-11-03" }]
  }
}
```

- Values are decimal strings, never JSON numbers, and null where there is no data or a rate's
  denominator is zero. Percent rates are already multiplied by 100, as the catalog says.
- Week and month rows cover only days inside `from`..`to`; a partial first or last row says its
  own `from` and `to`.
- No dimensions in the first version. Breakdowns (by channel, campaign, custom dimension) are an
  additive change later, each bound to the table that has the dimension.
- The app's own pages call the same layer in process, not over HTTP, so the API can't drift from
  what dashboards show.

### Where it runs

`packages/semantic` compiles a query into a plan (bindings, filters, dates) and runs it through
the `WarehouseAdapter` (ADR 0002). It reads `wh` directly. When `agg` exists it becomes an
optimization with identical answers, and a test runs the same queries against both.

## Consequences

- One place decides what "spend" or "leads" means, so dashboards, targets, exports, the API, MCP
  and the AI can't disagree.
- Every number carries its currency, zone and completeness, so a mismatch is visible instead of
  silently wrong.
- Lead categories and organic key events become client settings that need a home and a UI.
- Adding a metric now needs a binding as well as a catalog entry; the binding test enforces it.

## Settled at acceptance

EJ accepted this ADR with its proposals (December 7, 2026). These are the defaults; a later ADR
can change any of them.

- Leads count `SUBMIT_LEAD_FORM`, `CONTACT`, `SIGNUP`, `BOOK_APPOINTMENT`, `REQUEST_QUOTE` and
  `PHONE_CALL_LEAD` by default, and a client can override the list. Later funnel stages (`IMPORTED_LEAD`, `QUALIFIED_LEAD`, `CONVERTED_LEAD`) are
  left out so one lead counts once.
- The Google stream changes to carry primary conversions per action (`metrics.conversions`
  segmented by action), so the conversion inputs can be bound.
- Whole-store revenue is net sales. Reconciling against the numbers an agency already reports checks
  this; if total sales turns out to be needed, that becomes a second metric, not a change to
  this one.
- Organic conversions count every GA4 key event in the Organic Search channel group until a
  client chooses its own.
- Email counts are email only; SMS and push become their own metrics when needed.
- `/v1/query` is `POST` only; `GET` can be added later, since it's additive.

## Open questions

- **Meta attribution window.** Conversions are counted under each ad set's own attribution
  setting, so numbers move if an advertiser changes it. Pinning the window and recording it on
  the connection would keep history stable.
- **Definitions matched to other reports.** Some agencies' existing reports define measures
  differently. Whether the catalog adopts any of those as extra metrics, each with its reason, is
  open.

## Amendment: comparing whole calendar months (2026-12-10)

- Status: Accepted

### Context

`previous_period` moved the reported days back by their own number of days, and `previous_year`
moved each date back a year. For a calendar month that isn't the month before: October (31 days)
was compared with August 31 to September 30, and March with January 29 to February 28. The
monthly report has always compared with the calendar month before, so a report built from its
starter showed different "against the month before" numbers from the page it came from. People
read "previous period" on a month as the month before.

### Decision

When the reported range is whole calendar months (from the 1st of a month to the last day of a
month, after the cut to `complete_through`):

- `previous_period` compares with the same number of whole months just before: October with
  September, March with February, a quarter with the quarter before.
- `previous_year` compares with the same calendar months a year earlier, so a February is
  compared with all of the other February, 28 or 29 days.
- Rows still line up one for one. Each row moves back by the same number of months, to the same
  day of the month, or to the month's last day when that month is shorter (March 29 to 31 all
  compare with February 28). A row that ends on a month's last day ends on the compared month's
  last day, so the compared rows cover the compared months whole at every granularity: April by
  day ends with March 30 to 31, and `compare_range` is the same at day, week, month and total.

Any other range keeps the rule above: `previous_period` moves back by the number of days reported,
and `previous_year` takes the same dates a year earlier, February 29 as the 28th.

### Consequences

- The compared range of a whole-month query can have a different number of days from the reported
  one. Ratios are unaffected; sums compare a month with a month, which is what people expect.
- This changes `/v1/query` results for whole-month ranges. It lands before `/v1` is published, so
  it's not a breaking change to a published API.
- Every caller reads it through `comparePeriods` in `packages/semantic`, so the app, the API, MCP,
  the AI and saved reports all agree.

### Settled at acceptance

The maintainer settled this on December 10, 2026, as the coordinator's decision under the
maintainer's delegation: whole calendar months compare with whole calendar months, the year before
the same way, and every other range keeps the shift by days.
