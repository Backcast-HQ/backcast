# @backcast/connector-recharge

## 0.24.0

### Patch Changes

- @backcast/connectors-sdk@0.24.0

## 0.23.0

### Patch Changes

- Updated dependencies [25c5278]
  - @backcast/connectors-sdk@0.23.0

## 0.22.0

### Patch Changes

- Updated dependencies [cd005b4]
- Updated dependencies [3987cfc]
  - @backcast/connectors-sdk@0.22.0

## 0.21.0

### Patch Changes

- @backcast/connectors-sdk@0.21.0

## 0.20.0

### Patch Changes

- Updated dependencies [c2efebf]
  - @backcast/connectors-sdk@0.20.0

## 0.19.0

### Minor Changes

- dd29922: New Recharge connector, in beta (ADR 0048): a subscription store's subscriptions, the charges that took money and a daily count of active subscriptions, from a pasted API token with read access only. Recharge is its own source and never adds into Shopify's revenue or orders. No customer data is read: no ids, names, emails, addresses or the customer's own cancellation comments.

  New metrics, each asked for as Recharge's own (`@recharge`): new, canceled and active subscriptions, subscription charges, subscription revenue (after discounts and refunds, before tax and shipping), subscription refunds and the subscription churn rate. Active subscriptions and churn start the day the store is connected, from the daily count: Recharge keeps no history of them. Churn divides a period's cancellations by the active count the day before it starts, and is empty with a `no_snapshot` warning when there's none. New breakdowns: `subscription.product`, `subscription.variant`, `subscription.interval`, `subscription.is_prepaid`, `subscription.cancellation_reason` and `subscription.charge_type`.

  A Recharge token can be made to expire. Its date is kept with the login, and the connection shows it, with a warning in the last week, so a new token can be pasted in time; an expired one asks for a new login.

  A custom metric that adds Recharge's subscription revenue to Shopify's revenue or gross sales counts the same orders' money twice: it now carries a `same_orders_overlap` warning, in the builder as it's built and wherever it's read, and can still be saved. Fields offers a **Revenue per charge (Recharge)** template.

  The warehouse gains `wh.subscriptions` and `wh.subscription_charges` as records, the products they name in `wh.subscription_products`, and `wh.subscription_snapshot` for the daily count. Subscriptions are kept whole under retention, as CRM deals are.

  Upgrade: none.

### Patch Changes

- @backcast/connectors-sdk@0.19.0
