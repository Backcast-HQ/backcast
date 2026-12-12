---
"@backcast/connector-ga4": minor
"@backcast/warehouse": minor
"@backcast/db": minor
"@backcast/demo": minor
---

GA4 lands items and users (ADR 0033): a new `items_daily` stream with items viewed, added to cart, checked out and purchased and item revenue by product, capped at each day's 2,000 most viewed items, and `users_daily`, `users_weekly` and `users_monthly` with GA4's own distinct users, total users and returning users for each whole day, ISO week and month, by channel group and for the whole property. Users are never added up across days or channels. Migration 0066 adds the four tables, with row level security. The demo store has all of it.
