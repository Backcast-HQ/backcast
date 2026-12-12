# 0034. Shopify data for marketing reports

- Status: Accepted
- Amends: [0002](0002-warehouse.md) (more columns on the Shopify facts),
  [0009](0009-semantic-layer-and-query-api.md) and [0032](0032-breakdowns-and-landed-metrics.md)
  (`order.`, `product.` and `customer.` dimensions, and a `distinct` aggregation). Adds to the
  metric catalog ([0004](0004-core-data-model.md)). Changes the connector SDK (`pseudonymize`,
  below).
- Date: 2026-12-11; accepted 2026-12-12
- Amended: distinct customers and cohorts (accepted 2026-12-12)
- Issue: [#185](https://github.com/Backcast-HQ/backcast/issues/185)

## Context

Backcast lands every sale line on a shop's orders (`wh.shopify_sales`) and one row per order
(`wh.shopify_orders`), each with the order's place (ADR 0031). That covers gross sales, discounts,
returns, net sales, orders and AOV. A marketing team reports on much more than that from Shopify,
and much of it either isn't read or is stored with no metric to reach it:

- **New and returning customers.** `customer_key` is always null, because the connector has no key
  to hash a customer id with. Without it nothing can split orders or sales into first and repeat
  purchases, which is the first question an ecommerce brand asks of its marketing.
- **Products.** Sale lines carry no product, so nothing can break sales down by product, vendor,
  type or SKU.
- **Where the order came from.** `source_name` is stored with no dimension. The sales channel's name
  (Online Store, Point of Sale, Shop), the discount code, and the visit that led to the order (its
  landing page, referring site and UTM tags) aren't read.
- **Stored but unbound.** Taxes (`total_tax`), shipping (`line_type = 'shipping'`) and units
  (`quantity`) are in every row, with no catalog metric.

### What Signal does

- Pulls orders with `app { name }` as the sales channel, the billing province and country,
  `customerJourneySummary { customerOrderIndex lastVisit { referrerUrl } }` and
  `displayFinancialStatus`.
- Has two grains: an order grain, and a product grain that reads
  `... on ProductSale { lineItem { title vendor sku product { id title } } }` off each sale.
- Calls an order "First-time" when its `customerOrderIndex` is 1 and "Returning" above that, and
  splits orders and sales by it. It never reads a customer id.
- Exposes the sales channel, the customer type, the order index, the referring site and product
  title, vendor, id and SKU as dimensions, and taxes, shipping and quantity as measures.

### What Shopify gives, and what it protects

Shopify sorts customer data into levels: level 0 is none, level 1 is customer data without name,
address, phone or email, and level 2 is those four. A public app needs Shopify's review for either
level. A custom app or a pasted token gets both levels when the shop asks for them.

| Field                                                                        | Scope           | Level |
| ---------------------------------------------------------------------------- | --------------- | ----- |
| `Order.customerJourneySummary` (order index, first and last visit, UTM tags) | `read_orders`   | 0     |
| `Order.app { name }`, `Order.discountCode`, `Order.sourceName`               | `read_orders`   | 0     |
| `ProductSale.lineItem` (title, variant title, vendor, SKU)                   | `read_orders`   | 0     |
| `LineItem.product { id productType }`                                        | `read_products` | 0     |
| `Order.customer { id }`                                                      | `read_orders`   | 1     |
| `Order.shippingAddress`, `Order.billingAddress` (ADR 0031)                   | `read_orders`   | 2     |

`customerOrderIndex` is "the position of the current order within the customer's order history",
test orders excluded. It answers new or returning for every order with a known customer, without
Backcast ever seeing who the customer is. `customerJourneySummary.ready` is false until Shopify has
worked the journey out, shortly after the order, and the summary is null for orders with no
online-store session (most point-of-sale and draft orders).

## Decision

### What the connector reads

Both streams read, for each order:

| Field                                            | Column                                                                |
| ------------------------------------------------ | --------------------------------------------------------------------- |
| `customerJourneySummary.customerOrderIndex`      | `customer_order_index` (1 or more; null when unknown)                 |
| (from the index)                                 | `customer_type`: `new` at 1, `returning` above, null when unknown     |
| `app.name`                                       | `sales_channel` ("Online Store", "Point of Sale")                     |
| `discountCode`                                   | `discount_code`                                                       |
| `customerJourneySummary.lastVisit.landingPage`   | `landing_path`: the path only                                         |
| `customerJourneySummary.lastVisit.referrerUrl`   | `referring_host`: the host only                                       |
| `customerJourneySummary.lastVisit.source`        | `visit_source` ("google", "direct", "klaviyo")                        |
| `customerJourneySummary.lastVisit.utmParameters` | `utm_source`, `utm_medium`, `utm_campaign`, `utm_content`, `utm_term` |

- **The last visit, as Signal reads it.** It's the session that ended in the order, which is what
  a "where did this order come from" report means. When it has no UTM tags, the visit source and
  referring host still say where it came from.
- **Only the parts a report needs.** The landing page keeps its path and drops the query string and
  fragment, which can carry an email address, a click id or a checkout token. A path segment that
  looks like a token or id (16 or more letters, digits, `-` or `_`, with a digit) becomes `:id`, and
  a page under `/account`, `/checkout(s)`, `/orders`, `/password` or `/tools` keeps only that first
  segment, since those carry a customer's tokens. The referrer keeps its host. Each text value is
  trimmed and capped (paths at 500 characters, hosts at 255, everything else at 200); an empty
  value, or any value holding something shaped like an email address, is null.
- **One discount code.** Shopify's `discountCode` is the first code on the order. An order with
  several codes is counted under its first, so codes add up to the orders that used one.
- **A journey not ready yet** lands as null, like an order with no online visit. An order is read
  again whenever it changes inside the restatement window, so most fill in on a later run; the rest
  stay unknown, and reports show them under "(not set)".

The sales stream also reads, on each product sale:

| Field                           | Column          |
| ------------------------------- | --------------- |
| `lineItem.product.id` (numeric) | `product_id`    |
| `lineItem.title`                | `product_title` |
| `lineItem.variantTitle`         | `variant_title` |
| `lineItem.vendor`               | `vendor`        |
| `lineItem.sku`                  | `sku`           |
| `lineItem.product.productType`  | `product_type`  |

The title is the line's title as sold, so last year's sales keep last year's names. The type is
the product's current type (lines don't keep one), and null when the product has since been
deleted. Lines that aren't products (shipping, tips, fees) have null product columns.

`Product` needs the `read_products` scope, which Backcast doesn't require. Each sales run reads the
granted scopes (one small request) and asks for the product's id and type only when
`read_products` (or `write_products`) is there. Without it, the title, variant, vendor and SKU still
land, and `product_id` and `product_type` are null. The docs say to add the scope for sales by
product type.

### Where it lands

As ADR 0031 did for place, every sale line carries its order's columns, so sales split by customer
type, channel, code or UTM without a join, and `wh.shopify_orders` carries them for order counts.

- Migration 0064 adds the six product columns to `wh.shopify_sales`.
- Migration 0067 adds the eleven order columns above to `wh.shopify_orders` and `wh.shopify_sales`,
  with a check that `customer_type` agrees with `customer_order_index`.
- Both are added nullable. Rows loaded before have nulls until their order is synced again; a
  connection's next backfill fills them, and the docs say so.
- RLS is unchanged: the columns are on tables that already have `workspace_isolation` and
  `system_all`.
- No new tables. `source_name` stays as it is; `sales_channel` is its readable name.

### The catalog

Inputs, all from the sales lines or orders already landed, in the shop's currency and converted
like every amount:

| Key                          | What it is                                                                                         |
| ---------------------------- | -------------------------------------------------------------------------------------------------- |
| `taxes`                      | `total_tax` on every line, returns included (negative), as Shopify's sales report counts taxes     |
| `shipping`                   | Shipping lines after discounts, before tax, refunds netted                                         |
| `total_sales`                | `total_amount` on every line but tips and gift cards: net sales + shipping + duties + fees + taxes |
| `units_sold`                 | `quantity` on product lines bought (an order or an edit)                                           |
| `units_returned`             | `quantity` on product lines taken back, negative                                                   |
| `net_units`                  | `units_sold` + `units_returned`                                                                    |
| `new_customer_orders`        | Orders with `customer_type = 'new'`                                                                |
| `returning_customer_orders`  | Orders with `customer_type = 'returning'`                                                          |
| `typed_orders` (internal)    | Orders with a known customer type                                                                  |
| `new_customer_revenue`       | Net sales on new customers' orders                                                                 |
| `returning_customer_revenue` | Net sales on returning customers' orders                                                           |

Rates, each a ratio of sums:

| Key                       | Numerator / denominator                         |
| ------------------------- | ----------------------------------------------- |
| `returning_customer_rate` | `returning_customer_orders` / `typed_orders`    |
| `units_per_order`         | `units_sold` / `orders`                         |
| `cost_per_new_customer`   | `spend` / `new_customer_orders`, direction down |

`returning_customer_rate` divides by orders with a known type, not all orders, so a shop with many
point-of-sale orders doesn't read as all-new. New customers are counted as first orders: each
customer has exactly one, so the count of new customers and of their first orders is the same
number, and it adds up across days, which a count of distinct customers wouldn't.

Taxes, shipping and total sales go into the catalog with the definitions above. They are our
reading of Shopify's sales model and are to be checked against a live store's sales report, as
ADR 0009 says of returns.

### Dimensions

Built-in dimensions, named by the kind of fact they split (ADR 0032), not by vendor, so another
store platform can fill them later:

| Key                                                                                                 | Column                               | Bindings                 |
| --------------------------------------------------------------------------------------------------- | ------------------------------------ | ------------------------ |
| `order.customer_type`                                                                               | `customer_type` (`new`, `returning`) | Shopify orders and sales |
| `order.sales_channel`                                                                               | `sales_channel`                      | Shopify orders and sales |
| `order.discount_code`                                                                               | `discount_code`                      | Shopify orders and sales |
| `order.landing_page`                                                                                | `landing_path`                       | Shopify orders and sales |
| `order.referring_site`                                                                              | `referring_host`                     | Shopify orders and sales |
| `order.visit_source`                                                                                | `visit_source`                       | Shopify orders and sales |
| `order.utm_source`, `order.utm_medium`, `order.utm_campaign`, `order.utm_content`, `order.utm_term` | `utm_*`                              | Shopify orders and sales |
| `product.title`                                                                                     | `product_title`                      | Shopify sales            |
| `product.variant`                                                                                   | `variant_title`                      | Shopify sales            |
| `product.vendor`                                                                                    | `vendor`                             | Shopify sales            |
| `product.type`                                                                                      | `product_type`                       | Shopify sales            |
| `product.sku`                                                                                       | `sku`                                | Shopify sales            |

- Each Shopify binding declares the columns it has (ADR 0032). Orders have no product, so orders
  and AOV split by a `product.` dimension have no data, with the `not_by_dimension` warning;
  sales, units, discounts and returns split by product.
- Every other input (ad spend, sessions, email) has none of these, and is left out of such a query
  with the same warning, as with `web.` and `geo.` today.
- `source_name` gets no dimension: `order.sales_channel` is the same thing, named for people.

### Demo data

The demo generator gives its orders a customer order index (about a third returning), a channel
(mostly Online Store, some Point of Sale and Shop), a few discount codes, UTM tags that match its
ad campaigns, and its sale lines a small catalog of products, vendors and types.

### Protected customer data

- Everything above is level 0: Shopify doesn't count it as customer data, and the connector needs
  no access beyond `read_orders` (and `read_products`, optionally, for product types). Nothing new
  can be refused for lack of protected data access, so the address fallback (ADR 0031) stays the
  only one.
- No name, email, phone, address, customer id, IP address, browser or session id is read. The
  landing page and referrer are cut to the path and host for that reason.
- A discount code can be unique to one customer (a welcome code from an email flow). It is still
  only the code, as Shopify's own discount reports show it, and can't be turned back into the
  customer without the shop's own records.
- The three privacy webhooks keep working unchanged: none of this is customer data, so
  `customers/data_request` and `customers/redact` still have nothing to return or erase, and
  `shop/redact` erases these columns with the rest of the store's rows.

### The customer key (an SDK change)

New and returning doesn't need a customer id. Counting distinct customers, cohorts and repeat
purchase rates over a period do. AGENTS.md allows a hashed customer id for that, and the column
exists. It stays null until the connector SDK gives a connector a way to hash. The maintainer
accepted this contract change with the ADR (2026-12-12); it ships as its own change, additive, so no
existing connector changes:

- `ConnectorContext.pseudonymize(value: string): string` returns the lowercase hex HMAC-SHA256 of
  the value under a key for the workspace. The runner derives the key with HKDF-SHA256, info
  `backcast:pseudonym:v1`, from the workspace's earliest data key, the one the vault's fingerprints
  already use (ADR 0010). That key is wrapped by the master key, so the pseudonym key is as secret
  as the master key, but unlike a key derived from the master key itself it survives master key
  rotation (which would otherwise change every customer's key) and works with a keyring that never
  hands out its key (a KMS). The connector never sees the key. The SDK's test context uses a fixed
  test key. If that data key is ever destroyed (the workspace deleted, say), every pseudonym the
  workspace holds can no longer be recomputed or linked to a new one: a crypto-shred, as intended.
  Pseudonyms and fingerprints read the same data key, and a test pins them to it so they can't drift
  apart.
- **Why in the connector.** The connector's rows land in `raw` as they are, kept for replay. If the
  warehouse hashed the id instead, raw Shopify customer ids would sit in `raw.records`.
- **Why keyed, and why per workspace.** A plain hash of a Shopify customer id can be reversed by
  hashing every id in order. A key per workspace means the same customer has the same key across a
  workspace's connections (a brand with two stores), and the keys can't be linked across workspaces.
- With it, the connector reads `Order.customer { id }`, which needs the `read_customers` scope and
  level 1 access. Backcast asks for neither: the connector reads the customer only when the shop
  granted `read_customers`, as it reads products only with `read_products`, and a shop that refuses
  level 1 loads orders with a null key, logged on the run, as ADR 0031 does for addresses (level 2
  includes level 1, so a refusal drops the place and customer first, then the customer alone). The
  key goes on `wh.shopify_orders` and, so sales split by customer, on `wh.shopify_sales` (migration
  0070). Guest checkouts have no customer, so a null key. And the privacy
  webhooks change: `customers/redact` sets `customer_key` to null on the rows whose key is the
  redacted customer's, in `wh` and in `raw.records`; `customers/data_request` reports that Backcast
  holds only a keyed hash and the orders' report data.

The Shopify customer key is a separate change, stacked on the SDK change.

### Distinct customers and cohorts (amendment, accepted 2026-12-12)

The catalog sums every input by day and then over the period (ADR 0009). A count of distinct
customers can't be summed: a customer who orders on Monday and Friday is one customer in the week,
not two. So the semantic layer gains one aggregation:

- **`distinct` inputs.** An input with `aggregation: "distinct"` names a binding whose `distinct`
  column is counted once per period, not summed. The engine reads it with one query that joins the
  result's periods (each day, week or month, the whole range for `total`, or the periods asked) to
  the rows by date: `count(distinct <column>)` per period, and per group when the query splits by a
  dimension, under the binding's filter, with column filters applied in the query so a customer under
  two filtered values is one. Keys never leave the database. Rows with a null key count in no distinct input. The day rows the engine reads for which
  days have data are unchanged, so no rows still means no data, and a reported period where no row
  matches is 0. A distinct input is never summed across periods, connections or groups: a total row
  is its own query. A rate over a distinct input is still a ratio of the period's values.
- **Catalog.** Inputs, each over Shopify orders with a customer key:
  - `customers`, Customers: distinct customers with an order in the period.
  - `returning_customers`, Returning customers: distinct customers with a returning order in the
    period (customer type `returning`).
  - `keyed_orders` (internal): orders with a customer key, summed as usual.
  - `keyed_revenue` (internal): net sales on sale lines with a customer key.

  And rates: `orders_per_customer` (`keyed_orders` over `customers`), `revenue_per_customer`
  (`keyed_revenue` over `customers`, currency) and `returning_customer_share` (`returning_customers`
  over `customers`, percent). Each counts only keyed orders on both sides, so guest checkouts and
  shops without `read_customers` don't drag them down: they have no data rather than zero.

- **Cohorts.** A dimension, `customer.cohort`: the month (`YYYY-MM`, in the brand's reporting zone)
  of the customer's first order, the earliest report date of their orders with customer order index
  1 in the brand's stores in reports. A workspace holds many brands, and someone's first order with
  one brand says nothing about when they joined another, so the lookup never leaves the brand. It
  isn't stored: a binding column can be an SQL expression, with a join it needs, and this one joins
  each query once to the brand's first-order months by customer key, so a restated or backfilled
  first order moves the customer to the right cohort with no rewrite. A customer whose
  first order isn't loaded (before the backfill window, or with no journey) falls under null. Split
  by it with a monthly granularity, customers, orders and revenue make the cohort table: each cohort
  month's customers, and what they bought in each later month. Every Shopify orders and sales binding
  with a customer key declares it; any other input answers `not_by_dimension`.
- Distinct counts by `order.*` and `product.*` dimensions work the same way, per group: customers by
  channel, by UTM campaign, or who bought a product. By product, customers are read from the product
  lines they bought (a re-cut over `wh.shopify_sales`), so a customer counts under each product.

### Cost and quota

- The sales query asks for four more small objects per order (the app, the journey summary, its
  last visit and the UTM tags) and two per product sale (the line item and its product). Signal runs
  the line item and product at the same page sizes. The sales page drops from 40 to 25 orders until
  the fixtures are recorded again against a live shop and `requestedQueryCost` checked.
- The orders query asks for the same four objects per order, which would take a page of 250 orders
  past the 1,000-point limit on one query. Its page drops to 100 orders.
- No new requests per order, and no new streams.

## Consequences

- Reports can split orders and sales into new and returning customers, by channel, discount code,
  landing page, referring site and UTM tag, and sales and units by product, vendor, type and SKU.
- Taxes, shipping, total sales, units and the customer mix become metrics, with targets.
- Shopify's own attribution (the last visit) sits beside GA4's and the ad platforms'. The three
  will disagree, and the docs say which is which.
- More, smaller pages per sync.
- Distinct customers, customers per order and revenue per customer, and monthly cohorts come with the customer key, through one new aggregation (`distinct`) in the semantic layer.
- Changing the warehouse schemas and catalog is a shared contract change, made here and nowhere
  else.

## Open questions

None. The maintainer accepted the connector SDK change (`pseudonymize`) above with this ADR.
