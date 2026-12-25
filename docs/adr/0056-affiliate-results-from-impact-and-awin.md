# 0056. Affiliate results from Impact.com and Awin

- Status: Accepted (2026-12-24)
- Amends: [0002](0002-warehouse.md) (new `wh` tables `affiliate_partners`,
  `affiliate_action_daily` and `affiliate_click_daily`), [0009](0009-semantic-layer-and-query-api.md)
  (new catalog metrics for affiliate actions, sales, commission and clicks). Follows
  [0042](0042-never-blend-sources.md) (each network is its own source, and nothing adds affiliate
  sales to Shopify's revenue or commission to ad spend) and
  [0028](0028-a-platforms-day-is-the-brands-day.md) (actions carry timestamps, so they're counted
  on the brand's days).
- Date: 2026-12-23
- Issues: [#336](https://github.com/Backcast-HQ/backcast/issues/336) (Impact.com),
  [#337](https://github.com/Backcast-HQ/backcast/issues/337) (Awin),
  [#338](https://github.com/Backcast-HQ/backcast/issues/338) (Shopify Collabs)

## Context

Many Shopify brands pay affiliates, creators and publishers a commission on the sales they refer,
through a network such as Impact.com or Awin, or through Shopify Collabs. A team reports what the
program drove: sales and orders by partner, the commission paid, and the clicks behind them.

None of this fits a table Backcast has. Affiliate results aren't ad spend: commission is owed per
sale, and a sale's status changes after the fact as the brand approves or reverses it. They aren't
Shopify orders either, since the network decides which orders it credits.

Everything below is from the networks' public developer docs, read on December 23, 2026.

### Impact.com (Brand API)

- **Auth.** HTTP Basic with the account's SID and an auth token the brand makes under Settings >
  Technical > API. OAuth is "coming soon".
- **Actions** (`GET /Advertisers/{AccountSID}/Actions`, one campaign per call): each conversion,
  with `MediaPartnerId` and `MediaPartnerName`, `Amount` (the sale), `Payout` (the commission),
  `Currency`, `EventDate`, `ReferringDate` (the winning click), `LockingDate`, `State` (`PENDING`,
  `APPROVED` or `REVERSED`), `Oid` (the brand's order id) and `PromoCode`. A pending action becomes
  approved once its locking date passes, unless the brand reverses it first.
- **Limits.** A date range is at most 45 days and reaches back at most 3 years. Filtering by
  last-updated date doesn't catch state changes, so changed actions are found by event date or
  locking date. 1,000 requests an hour.
- **Clicks.** Click Export gives one day per call, only for dates after April 9, 2024, and allows
  10 calls a day. Report Export runs a report (CSV or JSON) over a date range, 100 a day, and its
  catalog names a click report by partner. Which report gives clicks by partner and day isn't
  documented in a form that can be checked without an account.

### Awin (Advertiser API)

- **Auth.** A bearer token that a user makes under User settings > API credentials, covering every
  account the user sees. Advertiser APIs are open only to brands on Awin's Accelerate and Advanced
  plans.
- **Transactions** (`GET /advertisers/{advertiserId}/transactions/`): a date range with
  `dateType` (`transaction`, `validation` or `amendment`), filtered by `status` (`pending`,
  `approved`, `declined` or `deleted`) and publisher. The public page doesn't render the response
  schema, so the publisher name, sale amount, commission and currency fields can't be confirmed
  from the docs.
- **Reports.** A campaign performance report aggregates clicks and transactions by publisher.
  Whether it gives them by day isn't confirmed.

### Shopify Collabs

No API reads Collabs' creators, links, clicks, referred orders or commissions. Shopify's Admin API
orders carry discount codes and an attribution field, but nothing documents that Collabs fills
them in.

## Decision

1. **Two sources, Impact.com first.** `impact` and `awin` are each their own provider, with a
   connector package built through the connector SDK and a pasted credential (Impact's SID and
   token, or Awin's token), stored with envelope encryption and never logged or returned to the
   browser. A connection is one Impact account (all of its campaigns, or the ones the team picks)
   or one Awin advertiser. Impact is built first, since its API is fully documented. Awin is built
   on the same tables once its transaction response is recorded from a real account. If that
   response lacks the publisher, sale amount, commission or currency, Awin waits, and its
   Integrations row says why.
2. **Tables.** All in `wh`, through one migration with up and down tests. Each table has
   `workspace_id`, `connection_id`, `run_id` and RLS, like every warehouse table:
   - `affiliate_partners`: the network's partner id and name, so a rename applies to all history.
   - `affiliate_action_daily`: per day, partner and state, the count of `actions`, `sale_amount`
     and `commission` (`numeric(20, 6)`), and `currency` and `source_tz`. State is `pending`,
     `approved` or `reversed`. Awin's `declined` and `deleted` both count as `reversed`.
   - `affiliate_click_daily`: per day and partner, `clicks`. A network or day with no click
     numbers has no row.
3. **Days.** An action is counted on the brand's day of its event (the sale), from its timestamp,
   not on the day it was approved. Clicks are counted on the network's report day.
4. **State changes are restated.** A row holds each action's state as of the latest sync. Every
   sync re-reads actions by event date over the trailing restatement window and replaces those
   days, so an approval or reversal moves the action from one state to another on its original
   day. The window is the longer of the two months every connector uses and 30 days past the
   account's longest locking period, so a sale isn't left showing as pending once it's locked.
5. **Metrics.** New catalog metrics, each bound to both sources and asked for by sourced key
   (`affiliate_sales@impact`):
   - `affiliate_actions`, `affiliate_sales` (sale amount) and `affiliate_commission`, which count
     pending and approved actions and leave reversed ones out. A report can filter or split them by
     `affiliate.state`.
   - `affiliate_clicks`.
   - Derived, as ratios of sums: `affiliate_commission_rate` (commission over sales),
     `affiliate_conversion_rate` (actions over clicks) and `affiliate_return_on_commission` (sales
     over commission).
   - Dimensions: `affiliate.partner` and `affiliate.state`.
6. **Not blended.** Affiliate sales are never added to Shopify revenue, and commission is never
   added to ad spend or used in ROAS. A team that wants a total cost of marketing builds a custom
   metric (ADR 0045), which carries the usual cross-source warning.
7. **Partners aren't efforts yet.** An effort is a platform campaign, send or flow, and a
   partner is neither. Teams split results by partner instead.
8. **Shopify Collabs waits.** With no API, its Integrations row shows **No API yet**, linking
   #338. Reading Collabs orders from Shopify's own order data would be a Shopify dimension, a
   separate decision once a real Collabs order shows what Shopify records.

## Consequences

- Brands on Impact.com, and on Awin once checked, see affiliate sales, orders, commission and clicks
  by partner, next to their other channels and never added to them.
- Recent days' numbers move as the brand approves and reverses sales, and each
  network's docs page says so.
- Impact's 45-day range and hourly limit make a three-year backfill dozens of requests per
  campaign, which fits the limit. Click backfill depends on which click report the build finds.
  With only Click Export, it would reach back 10 days per day of syncing.
- Two connector packages, one migration, the new metrics, and docs pages. Each network ships in
  beta until a real account checks it.

## Open questions

Settled when accepted: the maintainer took every recommended answer below on December 24, 2026.
The build PRs make the checks these answers call for.

1. **Count pending sales by default?** Recommended: yes, pending and approved, with reversed left
   out, so recent days aren't empty while sales wait to lock. The other choice, approved only,
   matches what's paid but hides the last month.
2. **Restatement window.** Recommended: as item 4, the longer of two months and the longest
   locking period plus 30 days. If no locking period can be read from the account, 90 days.
3. **Awin before a real account?** Recommended: no. Build Awin only once a real transaction
   response confirms its fields, since its public docs don't show them.
4. **Partners as efforts later?** Recommended: not now. Revisit if teams ask to put a partner on
   an engagement with targets.

## Amended at build

Impact.com is built as a stack: migration `0116_wh_affiliate` (0115 is another change's), the
`@backcast/connector-impact` connector, the catalog metrics and bindings, and the connect flow in
the app, labeled Beta. Awin isn't built (answer 3). The build settled what the decision left open
this way:

1. **Tables.** As decided, with `wh.affiliate_action_daily` keyed by day, partner, state and
   `currency`: a partner's actions on two campaigns can come in two currencies, and the key keeps
   them apart rather than adding them raw (the semantic layer converts each). `partner_id` is 1 to
   100 characters and never empty; a partner's name is capped at 500. `actions` is positive (a day
   with none has no row); sale amounts and commissions carry no sign check, since a network can
   adjust either below zero. `wh.affiliate_partners` carries `run_id` and `updated_at`, as other
   dimensions do, and is filled the way every names table is: each action row carries its
   partner's name, and the load upserts it, so a rename shows on all history. Facts are restated
   by delete and insert only.
2. **Connector, unrecorded.** No Impact account was available, so the fixtures are built by hand
   from the Brand API reference's Action and Program schemas, with made-up ids and figures, and
   every point the reference leaves open is listed in
   `packages/connectors/impact/test/fixtures/README.md` for a recording from a real account to
   confirm. Until then the connector is labeled Beta.
3. **Reading actions.** Each run lists the account's programs (`/Campaigns`) and reads each one's
   actions by event date (`ActionDateStart` and `ActionDateEnd`, date-times carrying the brand
   zone's offsets) in ranges of at most 44 brand days, which stay under Impact's 45 days across a
   change of offset, following `@nextpageuri`. Every program is read, in any state, so a closed
   program's history stays. An action counts once by `Id`, since a list sorted newest first can
   shift while it's paged. `Amount` is the sale amount and `Payout` the commission, read as numbers
   or decimal strings and summed exactly; an unset amount (a lead) is 0. A partner takes the name
   on its latest action in the run. An action without an offset on its event date, a partner, a
   currency or a known state fails the run rather than being guessed at.
4. **Restatement window (answer 2).** The Brand API documents no locking period on a program
   (it's set on contract terms the API doesn't return), so no locking period can be read, and
   every connection re-reads 90 days, the answer's fallback. A per-account window (the longest
   locking period plus 30 days, where longer than 90) would need both a documented locking period
   and the connector SDK to take a window per connection rather than per stream, a shared-contract
   change this build doesn't make. Backfill is 1,090 days, just inside Impact's three years.
5. **No clicks.** Impact's public docs show no report giving clicks by partner and by day in a form
   that can be checked without an account: Click Export is per click, one day a call and 10 calls
   a day, and Report Export's handles (`adv_performance_by_ad_media_date` and the like) document no
   columns. So the connector has no click stream, `wh.affiliate_click_daily` gets no rows, and
   `affiliate_clicks` has no source (item 7). A real account can confirm a report and add the
   stream.
6. **Accounts and limits.** A login is one account; its SID is the connection's external account
   id, and the account is named by its programs, since the API gives the account itself no name.
   Impact's guide says a SID identifies the token, so a new token for the same account connects
   as a new account. `check` refuses credentials whose SID isn't the connection's. `rateLimit`
   declares 16 requests a minute, shared by the account (1,000 an hour); a 429 fails the run with
   Impact's `Retry-After`. A 90-day pass is one request to list programs and three a program.
7. **Metrics (answer 1).** As decided, each bound to `impact` only, since Awin isn't built.
   `affiliate_actions`, `affiliate_sales` and `affiliate_commission` read only pending and
   approved rows; reversed rows aren't read at all, so a split by `affiliate.state` shows
   `pending` and `approved`, never a `reversed` group, and a filter on `reversed` finds nothing.
   A day the stream synced with no counted actions reads 0, as CallRail's calls do (ADR 0049's
   `syncedDays`); a day outside what it synced is no data. Amounts convert from each row's
   currency. `affiliate.partner` shows a partner's latest name, or its id where the network gave
   none. Commission is direction-neutral and the commission rate down-is-good.
   `affiliate_clicks` is listed as having no source (a sourced key `affiliate_clicks@impact` is
   refused with "has no source yet"), and so is `affiliate_conversion_rate`, which divides by it;
   both move to Impact once item 5's report is confirmed. Nothing binds affiliate sales to
   `revenue` or commission to `spend` or `roas`, and a test checks their sources leave Impact out.
8. **In the app.** Impact.com connects from a brand's **Add a connection** with a pasted account
   SID (not secret) and auth token (secret, stored with envelope encryption as a login, never
   logged or sent back to the browser), labeled Beta, taking the brand's reporting zone.
   Integrations gains an Impact.com row, and Awin (#337) and Shopify Collabs (#338) rows marked
   **No API yet** with item 1's and item 8's reasons. Partners aren't efforts (answer 4).
