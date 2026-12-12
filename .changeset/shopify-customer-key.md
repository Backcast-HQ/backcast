---
"@backcast/connector-shopify": minor
"@backcast/db": minor
"@backcast/warehouse": minor
"@backcast/web": minor
"@backcast/demo": minor
---

Shopify orders and their sales now keep a pseudonymous customer key (ADR 0034). The key is the workspace's keyed hash of the customer's Shopify ID, computed with `ctx.pseudonymize`. The ID itself is never stored.

The connector reads the customer only where the app was granted the optional `read_customers` scope. A shop that refuses level 1 protected customer data loads its orders with no key, as addresses already degrade. Guest checkouts and test orders have no key.

Migration 0070 adds `customer_key` to `wh.shopify_sales`, workspace-wide customer indexes, and a `pseudonym_erasures` table.

Shopify's `customers/redact` now erases the customer at once in the workspace: their pseudonym is cleared from every order, sale line and raw row, and is kept on the erasure list so later syncs and reloads land them as nobody. `customers/data_request` logs how many orders hold the pseudonym.

Migration 0070 builds an index on `raw.records`, which Postgres cannot build concurrently on a partitioned table: on a large raw table, raw writes wait while it builds.
