---
"@backcast/semantic": minor
"@backcast/core": minor
"@backcast/web": minor
---

Customers and cohorts from Shopify's customer key (ADR 0034).

New metrics:

- **Customers** and **Returning customers** count each customer once per period and group, across a workspace's stores. They are never the days' counts added up; this is a new `distinct` aggregation in the catalog.
- **Orders per customer**, **Revenue per customer** and **Returning customer share** are built from them and from orders and net sales with a customer key, so guest checkouts are left out of both parts.

New dimension:

- **`customer.cohort`** is the month of a customer's first order, looked up at query time.
