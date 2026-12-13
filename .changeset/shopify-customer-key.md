---
"@backcast/connector-shopify": minor
"@backcast/db": minor
"@backcast/warehouse": minor
"@backcast/semantic": minor
"@backcast/core": minor
"@backcast/web": minor
"@backcast/demo": minor
---

Distinct customers and cohorts from Shopify (ADR 0034). Shopify orders and their sales now keep a pseudonymous customer key: the workspace's keyed hash of the customer's Shopify ID. The ID itself is never stored.

The connector reads the customer only where the app was granted the optional `read_customers` scope. A shop that refuses level 1 protected customer data loads its orders with no key, as it already does without addresses. Guest checkouts and test orders have no key.

New metrics:

- **Customers** and **Returning customers** count each customer once per period and group, across a workspace's stores, never by adding up the days' counts.
- **Orders per customer**, **Revenue per customer** and **Returning customer share** are built from them and from the orders and net sales that have a customer key, so guest checkouts are left out of both parts.

A new dimension, `customer.cohort`, is the month of a customer's first order.

Shopify's `customers/redact` webhook now erases the customer in the workspace at once: their pseudonym is cleared from every order, sale line and raw row, and kept on an erasure list so later syncs and reloads land them as nobody. `customers/data_request` logs how many orders hold the pseudonym.

Migration 0070 adds the customer key to Shopify sales, workspace-wide customer indexes and the erasure list. It also builds an index on `raw.records`, which Postgres can't build concurrently on a partitioned table, so on a large raw table, raw writes wait while it builds.
