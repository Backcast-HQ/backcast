---
"@backcast/core": minor
"@backcast/web": minor
---

Lookups are on by default (ADR 0043): lookups on the Fields page, fields that read any dimension of any source, the id dimensions (`campaign_id`, `email.*`, `product.id`), lookups in reports and `meta.lookups` in the query API, with no setting to change. Set `BACKCAST_LOOKUP_TABLES=off` to turn them off; what's saved is kept. A custom field over campaigns now groups other sources' metrics under its fallback instead of answering null for them.
