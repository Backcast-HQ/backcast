---
"@backcast/db": minor
"@backcast/warehouse": minor
"@backcast/semantic": patch
"@backcast/worker": minor
"@backcast/docs": patch
---

Skio as its own subscriptions source (ADR 0057, issue #350). The worker syncs Skio, and its subscription lines land in `wh.subscriptions`, `wh.subscription_products` and `wh.subscription_snapshot` beside Recharge's, never added to them: new, canceled and active subscriptions, churn and their breakdowns now answer `@skio`. Skio writes no charges, so subscription charges, revenue and refunds stay Recharge's alone. Migration 0115 adds `paused` to `wh.subscriptions.status`: a paused subscription is neither active nor canceled, so a pause is never churn.

Upgrade: migration 0115 runs on its own. Its down deletes paused subscriptions, which a Skio backfill reads back.
