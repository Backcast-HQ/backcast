---
"@backcast/core": minor
"@backcast/semantic": minor
"@backcast/web": minor
---

Id dimensions (ADR 0043, step 2), behind `BACKCAST_LOOKUP_TABLES`: `group_by` and `filter` take `campaign_id` (every ad platform's campaign id, beside `campaign_name`), Klaviyo's `email.campaign`, `email.campaign_id`, `email.flow` and `email.flow_id`, so email metrics split at all, and Shopify's `product.id`. Each reads a column the warehouse already holds. By `email.campaign` a flow's sends are "(not set)", and by `email.flow` a campaign's, so the groups add up to the whole. With the flag off, a query by one is refused.
