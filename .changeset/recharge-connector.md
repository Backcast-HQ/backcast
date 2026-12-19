---
"@backcast/db": minor
---

The warehouse gains subscriptions (ADR 0048): `wh.subscriptions` and `wh.subscription_charges` as records, the products they name in `wh.subscription_products`, and a daily count of active subscriptions in `wh.subscription_snapshot`, with no customer data in any of them. Subscriptions are kept whole under retention, as CRM deals are.

Upgrade: none.
