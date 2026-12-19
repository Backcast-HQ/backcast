# 0048. Subscriptions from Recharge

- Status: Accepted (2026-12-19)
- Amends: [0002](0002-warehouse.md) (new `wh` subject: subscriptions, with two record tables and a
  snapshot table), [0009](0009-semantic-layer-and-query-api.md) (new catalog metrics
  `subscriptions_new`, `subscriptions_canceled`, `subscriptions_active`, `subscription_charges`,
  `subscription_revenue`, `subscription_refunds` and `subscription_churn_rate`). Follows
  [0042](0042-never-blend-sources.md) and [0045](0045-custom-metrics-replace-blends.md): Recharge
  is its own source, never added to Shopify by Backcast. Follows
  [0041](0041-live-id-restatement.md) for deleted subscriptions.
- Date: 2026-12-18
- Issue: [#349](https://github.com/Backcast-HQ/backcast/issues/349)

## Context

Subscription brands report new, active and canceled subscriptions and subscription revenue beside
their marketing. Recharge is the most common subscription app on Shopify, and issue #349 asks for
it. No table in the warehouse holds subscriptions today.

What Recharge's current public API gives, from its official reference
([developer.rechargepayments.com/2021-11](https://developer.rechargepayments.com/2021-11/)):

- **Version.** The current version is V2, which Recharge used to call `2021-11`. It's chosen with
  the `X-Recharge-Version` header, and `v2` and `2021-11` both work. The base URL is
  `https://api.rechargeapps.com`. Lists page by cursor (`next_cursor`), up to 250 objects a page;
  page numbers stop at page 100.
- **Auth.** A merchant makes an API token in the Recharge admin and picks scopes per resource;
  requests send it in `X-Recharge-Access-Token`
  ([authentication](https://developer.rechargepayments.com/2021-11/authentication)). A token can
  expire after anything from 1 hour to 90 days, or never; Recharge recommends 90 days or less. An
  expired token gets `401`. `GET /token_information` returns the token's `scopes` and `expires_at`
  ([token information](https://developer.rechargepayments.com/2021-11/token_information)).
  OAuth exists only for partner apps, and getting a partner account needs acceptance into
  Recharge's Agency or Technology Partner Program; an app listed in Recharge's marketplace must use
  OAuth ([partner apps](https://docs.getrecharge.com/docs/partner-apps),
  [Tech Partner Program](https://docs.getrecharge.com/docs/join-the-recharge-tech-partner-program)).
  The partner docs give the install URL and token endpoint but not access or refresh token
  lifetimes.
- **Rate limits.** A leaky bucket per API token: 40 calls, leaking 2 a second, `429` when full,
  with "sleep at least 2 seconds and retry" as the advice. Increases go through Recharge support
  and need a new token ([rate limits](https://docs.getrecharge.com/docs/api-rate-limits)). An older
  support article and changelog say higher plans get double; the current page gives one limit for
  every plan.
- **Subscriptions** (`GET /subscriptions`, scope `read_subscriptions`,
  [reference](https://developer.rechargepayments.com/2021-11/subscriptions/subscriptions_list)).
  Filters: `status` (`active`, `cancelled` or `expired`), `created_at_min`/`max`, <!-- us-english-ignore: Recharge's own value -->
  `updated_at_min`/`max`, `sort_by` (including `updated_at-asc`). Each subscription has
  `created_at`, `updated_at`, `cancelled_at`, `cancellation_reason`,
  `cancellation_reason_comments` (free text, up to 1,024 characters), `price` (before discounts,
  tax and shipping), `quantity`, `presentment_currency`, `order_interval_unit` (`day`, `week`,
  `month`) and `order_interval_frequency`, `is_prepaid`, `external_product_id` and
  `external_variant_id` (the Shopify ids), `title`, `variant_title`, and `customer_id`,
  `address_id` and `analytics_data` (UTM tags).
- **Charges** (`GET /charges`, scope `read_orders`,
  [reference](https://developer.rechargepayments.com/2021-11/charges/charge_list)). A charge is one
  payment; each successful charge makes one or more orders on the store. Filters include
  `status`, `processed_at_min`/`max`, `updated_at_min`/`max` and `created_at_min`/`max`. A charge
  has `type` (`checkout` or `recurring`), `status` (`success`, `queued`, `error`, `refunded`,
  `partially_refunded`, `skipped`, `pending`, `pending_manual_payment`), `processed_at`,
  `currency`, `subtotal_price`, `total_discounts`, `total_tax`, `total_refunds`, `total_price`,
  `shipping_lines[].price`, `external_order_id.ecommerce` (the Shopify order id), and line items
  with `purchase_item_type` (`subscription` or `onetime`).
- **Orders** (`GET /orders`,
  [reference](https://developer.rechargepayments.com/2021-11/orders/orders_list)) mirror the
  store orders the charges made, with the same money fields. Shopify already reports those orders.
- **Store** (`GET /store`, scope `read_store`,
  [reference](https://developer.rechargepayments.com/2021-11/store/store_retrieve)): `currency`,
  `timezone.iana_name`, `external_platform` (`shopify`, `big_commerce`, `magento`, `headless`)
  and the platform domain.
- **Events** (`GET /events`,
  [reference](https://developer.rechargepayments.com/2021-11/events)) carry verbs such as
  `activated` and `cancelled`, but reach back **7 days only**. <!-- us-english-ignore: Recharge's own value -->

What the API can't do, which shapes the decision:

- **No history of a subscription's status.** A subscription holds its status now. Reactivating
  one clears `cancelled_at`, `cancellation_reason` and the comments, so a cancellation that was
  later undone disappears from history. An `expired` subscription has no expiry date. Events,
  which do record each change, keep 7 days. So the number of active subscriptions on a past day
  can't be read from Recharge, only estimated from today's records.
- **No counts or reports endpoint.** Recharge's own analytics have no public API. Every figure is
  built from listed objects.
- **No time zone statement.** The reference doesn't say what zone timestamps are in. Its examples
  carry a `+00:00` offset. The connector PR checks against a real store that every timestamp has
  an offset before it trusts any of them.
- **Ambiguous money fields.** `subtotal_price` on a charge is "the combined price of line items,
  excluding taxes and shipping", and it doesn't say whether discounts are taken off (the order
  object's description says they are). `total_refunds` has no refund date, so a refund counts on
  the charge's day, not the day it happened.

Every successful Recharge charge also becomes a Shopify order, so the same money reaches Backcast
twice: once as `revenue@shopify` and once from Recharge. ADR 0042 says Backcast never combines
sources, and ADR 0045 lets a team combine them in a custom metric. This ADR has to keep the two
apart and make a double count hard to build by accident.

## Decision

### Recharge is its own source

One provider, `recharge`, with its own connector and connections. A connection is one Recharge
store. Its metrics are asked for by sourced key (`subscription_revenue@recharge`). Backcast never
adds Recharge figures to Shopify's, nor reads Recharge to adjust Shopify's.

**Recharge binds no store revenue or order input.** It binds none of `revenue`, `orders`,
`gross_sales`, `discounts` or `returns`. Its money metric is `subscription_revenue`, a different
catalog metric, so `revenue@shopify` and a Recharge figure never share a metric key, and a report's
"Revenue" means Shopify everywhere. The two stay separate sources, and Shopify stays the ground
truth for store revenue, as ADR 0022 settled for HubSpot's `won_revenue`.

**How a team sees subscription share without double counting.** Two ways, both inside one source
or by the team's own choice:

- Within Shopify: ADR 0034's `sales_channel` dimension splits `revenue@shopify` and
  `orders@shopify` by the app that made the order, so Recharge's recurring orders are a channel of
  Shopify revenue. The connector PR records which `app { name }` values Recharge orders carry, in
  the docs page, and whether first orders through Shopify's checkout show as Online Store (open
  question 4).
- Across sources: a team may build a custom metric (ADR 0045) such as
  `subscription_revenue@recharge / revenue@shopify`. A ratio of the two is the honest use. A
  custom metric that **adds** `subscription_revenue@recharge` to `revenue@shopify` (or to
  `gross_sales@shopify`) counts the same money twice, so it carries a new `same_orders_overlap`
  warning, worded like `attribution_overlap`: the builder and every reader see it (open question
  2).

### Auth: a pasted API token, no workspace app

A connection stores a Recharge API token the merchant makes in their Recharge admin, with read
access to `read_subscriptions`, `read_orders` (charges) and `read_store`, and nothing else: no
`read_customers`, no write scopes. It's stored with envelope encryption (ADR 0006), never logged,
never returned to the browser, as HubSpot's service key is (ADR 0022).

- On connect and every run the connector reads `/token_information`. It refuses a token whose
  scopes include any write scope or lack one of the three, and it records `expires_at`. The
  connection shows the expiry date and warns seven days ahead; the setup page tells the merchant to
  pick no expiry or rotate it before the date. An expired token is `ReauthRequiredError`.
- On every run it reads `/store` and checks the store id against the connection's, so a token from
  another store can never mix two stores' subscriptions. A store whose `external_platform` isn't
  `shopify` still connects: nothing here depends on Shopify.
- **No `platform_apps` kind.** OAuth needs a Recharge partner account, which needs acceptance into
  a partner program, which a self-hoster won't have. A `recharge` workspace app kind, for an
  agency or Cloud that does join, is left for a later change if one is accepted (open question 1).
- Requests send `X-Recharge-Version: 2021-11`, which Recharge treats as V2. The connector paces
  itself to 2 requests a second per token and honors `429` with a sleep of at least 2 seconds.

### Days and time zones

Recharge gives timestamps, so days are exact, as for Shopify (ADR 0002): every record has a
`report_date` computed from its timestamp in the brand's reporting zone, and a job recomputes it
if the brand changes zone. `source_tz` is the store's `timezone.iana_name`, kept for reference.
Snapshot rows are dated the brand's reporting day the run read them.

### Tables

All in the `wh` contract through one migration with up and down tests, each with `workspace_id`,
`connection_id`, `run_id` and RLS like every warehouse table. Amounts are `numeric(20, 6)` with a
`currency char(3)`; counts are `bigint` or `integer` with `>= 0` checks.

**`wh.subscriptions`** (record, group-restated by `subscription_id`, kept whole under retention
like `wh.crm_deals`). One row per subscription, none per customer:

| Column                                       | From                                                              |
| -------------------------------------------- | ----------------------------------------------------------------- |
| `subscription_id` (key with `connection_id`) | `id`                                                              |
| `created_at`, `created_report_date`          | `created_at`                                                      |
| `canceled_at`, `canceled_report_date`        | `cancelled_at` (nullable)                                         |
| `status`                                     | `active`, `cancelled` or `expired`                                | <!-- us-english-ignore: Recharge's own value --> |
| `cancellation_reason`                        | `cancellation_reason`, trimmed, capped at 200 characters, or null |
| `product_id`, `variant_id`                   | `external_product_id.ecommerce`, `external_variant_id.ecommerce`  |
| `interval_unit`, `interval_frequency`        | `order_interval_unit`, `order_interval_frequency`                 |
| `is_prepaid`                                 | `is_prepaid`                                                      |
| `price`, `quantity`, `currency`              | `price`, `quantity`, `presentment_currency`                       |
| `source_tz`, `report_tz`                     | the store's zone, the brand's zone                                |

Partitioned by month on `created_report_date`. Product and variant names come from
`wh.subscription_products` (dimension: `product_id`, `variant_id`, `title`, `variant_title`), so a
rename applies to all history and a missing name is a left join.

**`wh.subscription_charges`** (record, group-restated by `charge_id`). One row per processed
charge, with no customer, address or order id:

| Column                                 | From                                                                     |
| -------------------------------------- | ------------------------------------------------------------------------ |
| `charge_id` (key with `connection_id`) | `id`                                                                     |
| `processed_at`, `report_date`          | `processed_at`                                                           |
| `charge_type`                          | `type`: `checkout` (a first order) or `recurring` (a renewal)            |
| `status`                               | `success`, `refunded` or `partially_refunded`                            |
| `currency`                             | `currency` (the charge's presentment currency)                           |
| `subtotal_price`                       | `subtotal_price`                                                         |
| `total_discounts`                      | `total_discounts`                                                        |
| `total_tax`                            | `total_tax`                                                              |
| `shipping`                             | sum of `shipping_lines[].price`                                          |
| `total_refunds`                        | `total_refunds`                                                          |
| `total_price`                          | `total_price`                                                            |
| `subscription_lines`, `onetime_lines`  | line items' `total_price` less `tax_due`, summed by `purchase_item_type` |

Only charges that took money land: `success`, `refunded` and `partially_refunded`. Queued,
skipped, failed and manual-payment charges are scheduled or failed payments, not revenue (left
out, below). Partitioned by month on `report_date`. `wh` stores only these reported fields;
net figures are computed in the binding.

**`wh.subscription_snapshot`** (snapshot, ADR 0002 period grain `snapshot`). Each run lists every
`status=active` subscription and counts them:

| Column                                                                                        | Meaning                                        |
| --------------------------------------------------------------------------------------------- | ---------------------------------------------- |
| key: `connection_id`, `date`, `product_id`, `interval_unit`, `interval_frequency`, `currency` | the day read and the group                     |
| `active_subscriptions`                                                                        | subscriptions active when read                 |
| `active_quantity`                                                                             | their `quantity` summed                        |
| `active_price`                                                                                | their `price * quantity` summed, in `currency` |

The last run of a day replaces that day's rows. A day with no successful run has no rows, which is
no data, never 0. Partitioned by month on `date`.

### Active subscriptions: a daily snapshot, never derived

`subscriptions_active` reads only the snapshot, from the day the connection was made onward.
Backcast doesn't derive past active counts from `wh.subscriptions` (subscriptions created by a day
and not canceled by it), because Recharge erases undone cancellations and dates no expiries:
every reactivated subscription would look active through the months it was canceled, and every
expired one would look active forever or vanish on an unknown day. A derived figure would be a
guess presented as data, and it would disagree with the snapshot for the same day. History before
the connection is shown as no data, and the Recharge docs page says why.

Listing every active subscription each run costs one request per 250 (a store with 100,000 active
subscriptions is 400 requests, about 3.5 minutes at Recharge's rate). It doesn't depend on
`wh.subscriptions` being complete, so a missed deletion can't skew it.

### Reading and restatement

- **Records by `updated_at`.** Subscriptions and charges are read with `updated_at_min` set to the
  last successful run's start less two days, sorted `updated_at-asc`, and each returned record
  replaces its group in `raw` and `wh` (ADR 0002's Shopify rule: restate by affected record, not
  by date window). A refund months later updates the charge, so it reaches all history. There's no
  trailing date window and no zero-row check for these streams, as ADR 0041 describes for group
  streams.
- **Deleted subscriptions.** Recharge can delete a subscription. A weekly job lists every
  subscription id (`status` unset, cursor pages) and deletes groups no longer there, per ADR 0041.
  Charges aren't deleted by the API, so they aren't reconciled.
- **Backfill.** Subscriptions: every subscription the store has ever had, because new and
  canceled counts by day read their `created_at` and `cancelled_at`. Charges: ADR 0002's 12
  months, processed in that range.
- **Snapshot.** Read once a run, dated today; never backfilled.
- **No reporting lag** is declared until the connector PR shows Recharge records arriving late.

### Catalog

| Metric                    | Kind                                                                                        | Direction |
| ------------------------- | ------------------------------------------------------------------------------------------- | --------- |
| `subscriptions_new`       | sum: subscriptions by `created_report_date`                                                 | up        |
| `subscriptions_canceled`  | sum: subscriptions with `cancelled_at`, by `canceled_report_date`                           | down      |
| `subscriptions_active`    | last (snapshot), as ADR 0022's `followers`                                                  | up        |
| `subscription_charges`    | sum: charges by `report_date`                                                               | up        |
| `subscription_revenue`    | sum: `subtotal_price - total_refunds` by `report_date`, converted per row (below)           | up        |
| `subscription_refunds`    | sum: `total_refunds` by `report_date`                                                       | down      |
| `subscription_churn_rate` | ratio: `subscriptions_canceled` in the period over `subscriptions_active` on the day before | down      |

- `subscription_revenue` is net of discounts and refunds, before tax and shipping, the closest
  match to Shopify's net sales. If the connector PR finds `subtotal_price` is before discounts, the
  binding takes `total_discounts` off too; the definition is fixed in the binding and tested
  against a real store's charges, and history follows (ADR 0002).
- `subscription_churn_rate` is a ratio of sums: cancellations summed over the period, over the
  snapshot on the last day before the period starts. With no snapshot that day it's null with
  `no_snapshot`, never a guess. It's computed, never stored.
- Average revenue per charge is `subscription_revenue / subscription_charges`, computed, offered as
  a starter custom metric only if open question 3 says so.
- **Breakdowns.** `charge_type` (checkout or recurring) on the charge metrics; `product` (the
  Shopify product and variant, by name), `interval` ("1 month", "2 weeks") and `is_prepaid` on
  the subscription and snapshot metrics; `cancellation_reason` on `subscriptions_canceled`. A
  metric asked for by a dimension its table lacks answers null with `not_by_dimension`.
- **Currency.** Each charge and subscription keeps its presentment currency. Amounts are converted
  to the brand's reporting currency per row on its `report_date` from `wh.fx_rates`, before
  summing (ADR 0009). A missing rate makes the value null with `missing_fx_rate`. Recharge gives no
  shop-currency amount, so for a store selling in several currencies Recharge's converted revenue
  won't match Shopify's shop-money figures to the cent; the docs page says so.
- Every metric is asked for by sourced key under ADR 0042. All bind only on `recharge` today; a
  later subscription app (open question 5) binds the same metrics as its own source.

### Cancellation reasons are categories

`cancellation_reason` is the reason the customer picked from the store's list (Recharge's merchant
settings define the list), so it's a category, kept as a dimension. It's trimmed and capped, and a
value is data, never instructions. Because the API accepts any string there, a store whose
reasons look like free text (many distinct values) gets them folded: the dimension shows the 50
most common reasons over the connection's history and `(other)` for the rest. The connector PR
sets the threshold from a real store.

`cancellation_reason_comments`, the customer's own words, is never read: it's free text that can
hold names, emails or anything else, and reasons cover the reporting need.

### No personal data

Nothing about a customer lands in `raw` or `wh`: no `customer_id`, `address_id`, email, name,
phone, address, payment method, UTM tags or order ids. The connector strips them from each record
before it reaches `raw.records`, so a replay can't bring them back. Backcast counts subscriptions
and charges, not people. Backcast keeps no personal data from Recharge, so Shopify's
privacy webhooks need no Recharge counterpart.

### Efforts

None. Subscriptions and charges are outcomes, not marketing efforts (as HubSpot deals in ADR
0022).

### Left out

- **Customers.** Subscriber counts (people with at least one active subscription), new versus
  returning subscribers and lifetime value need a customer key. Recharge's customer id would need a
  keyed hash (ADR 0034's pseudonym key) and `read_customers`. Not now (open question 6).
- **Failed and upcoming charges.** `error` charges, retries, `queued` and `skipped` charges: a
  dunning or forecast report, not marketing.
- **MRR.** Monthly recurring revenue normalizes each subscription's price by its interval and
  says nothing about what was charged. The snapshot keeps `interval_unit`, `interval_frequency`
  and `active_price`, so it can come later as a computed metric without a migration.
- **Expirations as a metric.** Expired subscriptions have no expiry date; they leave the snapshot
  and don't count as canceled.
- **Events.** Seven days of retention can't support history; reading them each run to catch
  reactivations would be a second, partial record of the same changes.
- **Recharge orders.** They mirror the store orders Shopify reports.
- **Subscription UTMs** (`analytics_data`). Shopify orders already carry the visit's UTM tags (ADR
  0034).
- **Bundles, plans, discounts, one-time products, memberships and the storefront API.**

## Consequences

- Subscription brands get new, canceled and active subscriptions, churn and subscription revenue
  as their own source, with no change to Shopify's numbers or to any existing table.
- Active subscriptions and churn start the day a brand connects Recharge; there's no history
  before it. That's a real gap at onboarding, and it's honest: Recharge doesn't hold that history.
- Cancellations can drop on past days when a subscription is reactivated, because Recharge erases
  the old cancellation. The docs page says so; the snapshot is unaffected.
- A pasted token is the simplest setup for a self-hoster, but tokens can expire; the expiry
  warning and the reauth state carry that.
- A new `same_orders_overlap` warning joins `attribution_overlap` in the custom metric builder.
- Listing every active subscription each run is the heaviest call; for very large stores it needs
  a raised rate limit from Recharge, which the setup page mentions.
- No PRO code is involved.

## Alternatives considered

- **Derive active subscriptions from records.** Gives history from day one, but wrong wherever a
  subscription was reactivated or expired, with no way to tell how wrong. Rejected (above).
- **Fill past snapshot days from events.** Events keep 7 days, so at most a week before connecting.
  Not worth a second reading path.
- **Bind `revenue` and `orders` on Recharge.** Recharge would then be a "revenue" source beside
  Shopify, and adding the two (the obvious custom metric) would double count every subscription
  order. Rejected for `subscription_revenue`, its own metric.
- **Mark Shopify's Recharge orders from Recharge's `external_order_id`.** It would join two
  sources inside Backcast, which ADR 0042 rules out. Shopify's own `sales_channel` does the same
  job within one source.
- **Daily charge facts instead of charge records.** Smaller, but refunds change charges after any
  trailing window, and Recharge gives `updated_at` to restate exactly by charge. A charge record
  holds no personal data.
- **OAuth partner app first.** Needs a partner program acceptance Backcast doesn't have and a
  self-hoster can't get.

## Open questions

Settled when accepted: the maintainer took every recommended answer below on December 19, 2026.
The connector PRs make the checks these answers call for.

1. **A Recharge workspace app.** Should Backcast apply to Recharge's partner program so Cloud (and
   agencies that join) can connect stores by OAuth, adding a `recharge` app kind later?
   Recommended: not now; ship the pasted token, and revisit when a Cloud customer asks.
2. **The overlap warning.** Is a `same_orders_overlap` warning on a custom metric that adds
   `subscription_revenue@recharge` to Shopify's revenue inputs enough, or should the builder refuse
   that sum? Recommended: warn, don't refuse; ADR 0045 lets a team build what it wants, and
   refusing would be Backcast deciding for them.
3. **Starter custom metrics.** Offer "Subscription share of revenue"
   (`subscription_revenue@recharge / revenue@shopify`) and "Revenue per charge" as starters,
   accepted by a person? Recommended: yes for revenue per charge (one source); offer the share only
   on request, since it reads two sources.
4. **Shopify's view of Recharge orders.** If first orders through Shopify's checkout land as
   Online Store rather than Recharge's channel, is `sales_channel` still the advised split?
   Recommended: yes, documented as "renewals only", with checkout charges available from Recharge's
   own `charge_type`.
5. **Other subscription apps** (Skio, Loop, Shopify Subscriptions). Should they bind these same
   metrics as their own sources? Recommended: yes, each under a short ADR naming its fields; the
   tables here have nothing Recharge-specific but the column sources.
6. **Subscribers, not subscriptions.** Should a later change add a keyed customer hash for
   subscriber counts and subscriber lifetime value? Recommended: not until a report needs it;
   subscription counts answer #349.
7. **Unverifiable from the docs; checked in the connector PR against a real store:** that every
   timestamp has an offset; whether `subtotal_price` is after discounts; that `read_orders` covers
   charges for a merchant-made token as the reference says; and how many distinct cancellation
   reasons a real store has. Recommended: the connector PR records each answer in its description
   and amends this ADR's "Amended at build" section.

## Amended at build

Built as decided, as migration `0106_wh_subscriptions` (0105 is another change's), the
`@backcast/connector-recharge` connector (Beta), the catalog metrics and bindings, the
`same_orders_overlap` warning and the revenue per charge template. Its fixtures are built by hand
from the 2021-11 reference, so every point of open question 7 waits on a recording from a real
store, listed in `packages/connectors/recharge/test/fixtures/README.md`. The build settled what the
decision left open this way:

1. **Tables.** As decided, plus `source_tz` and `report_tz` on both record tables and `source_tz`
   on the snapshot, as on every warehouse table. `product_id` and `variant_id` are `''` where
   Recharge has none, so the snapshot's key has no nulls. `drop_expired_partition` refuses
   `wh.subscriptions` as it does `wh.crm_deals`, and `KEPT_WHOLE` lists it.
2. **Days.** The connection takes the brand's reporting zone when it's made (`timeZone: null`, as
   HubSpot's does), so raw's days and the snapshot's day are the brand's; the store's
   `timezone.iana_name` lands on each row as `source_tz`. Report dates are computed in the brand's
   zone at load, and a change of zone reloads the groups as Shopify's and HubSpot's records do: no
   job of its own was added.
3. **Reading.** An incremental read's cursor is its own start; the next reads `updated_at_min` from
   it less two days (a first read, from the window's first day less one). Subscriptions backfill
   by `updated_at` over ten years, the most the SDK plans, and the oldest window reads everything
   changed before its end, so every subscription the store has had loads. Charges backfill a year
   by `processed_at`. A subscription's raw row is dated its last change, as a table kept whole
   needs; a charge's, the day it was processed. A paid charge is assumed never to go back to
   unpaid, so charges carry no tombstones.
4. **Token.** Listing, `check` and every read check `/token_information` and `/store`. A token's
   `expires_at` never changes, so it's recorded once, when it's pasted, as the login's credential
   expiry (a new `tokenExpiry` on the web's provider setup, only for a connector that can't
   refresh); the brand's connection card shows the date, and in its last seven days, or once it
   has passed, says to paste a new token. The client spaces each token's calls 500 ms apart, and
   on a 429 sleeps at least 2 seconds (longer if `Retry-After` says) and sends the call again, five
   times at most, before leaving it to the runner.
5. **Breakdowns** are named `subscription.`: `subscription.charge_type`,
   `subscription.interval` ("1 month", "2 weeks"), `subscription.is_prepaid` (`prepaid` or
   `not prepaid`) and `subscription.cancellation_reason`. The decision's one `product` split is
   two, as Shopify's `product.title` and `product.variant` are: `subscription.product`, the product's
   name by its id, which the snapshot can carry too, so churn splits by product; and
   `subscription.variant`, the variant's name, on new and canceled subscriptions only.
6. **What the snapshot can't split.** Its key has no `is_prepaid` and no variant, so
   `subscriptions_active` and `subscription_churn_rate` by `subscription.is_prepaid` or
   `subscription.variant` answer null with `not_by_dimension`.
7. **Churn.** Its denominator is a new internal input, `subscriptions_active_before`: the same
   snapshot binding, read as a level on exactly the day before each period (a new `opening` flag on
   a `last` input). A period with no snapshot that day is null with the new `no_snapshot` warning,
   naming the first such day. As for CRM deals, a day with no cancellations has no rows, so it's no
   data rather than 0, and a daily churn rate is null on such a day.
8. **Revenue.** `subscription_revenue` is `subtotal_price - total_refunds`, unclamped: a refund that
   includes tax or shipping can take a charge below 0. Whether `subtotal_price` is after discounts
   is still to be checked against a real store (open question 7).
9. **Cancellation reasons** fold past the 50 most common for the connection, counted over its
   history at query time, into `(other)`. With no real store to measure, the threshold stays the
   decision's 50.
10. **`same_orders_overlap`** names `recharge` and `shopify` on a custom metric whose run of
    additions holds `subscription_revenue@recharge` and `revenue@shopify` or
    `gross_sales@shopify`. Every query of it returns the warning, and the builder shows it as the
    metric is built; it can still be saved.
11. **Starter (open question 3).** "Revenue per charge (Recharge)",
    `subscription_revenue@recharge / subscription_charges@recharge`, joins the Fields page's store
    templates. The subscription share of Shopify's revenue isn't offered.
12. **Shopify's view (open question 4).** The docs page advises Shopify's `sales_channel` for
    renewals only, with first orders read from Recharge's `charge_type`. The app name Recharge's
    orders carry on Shopify waits on a real store.
13. **Open question 7, pending a recording:** the connector refuses any timestamp without an
    offset rather than trust it; `subtotal_price` is assumed after discounts; `read_orders` is
    assumed to cover charges; the number of distinct reasons is unknown. The 2021-11 subscription
    names its product in `product_title`, not the `title` the table above says: the connector reads
    `product_title`, then `title`.
14. **No reporting lag** is declared. The record streams' 60-day restatement window is nominal:
    their reads go by `updated_at`, not by it.
