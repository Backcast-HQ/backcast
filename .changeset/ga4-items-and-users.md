---
"@backcast/connector-ga4": minor
"@backcast/warehouse": minor
"@backcast/db": minor
"@backcast/demo": minor
"@backcast/core": minor
"@backcast/semantic": minor
"@backcast/web": minor
---

GA4 loads and reports items and users (ADR 0033).

Items: items viewed, added to cart, checked out and purchased, item revenue and the item view-to-purchase rate, by product, for each day's 2,000 most viewed items. They split by the new `web.item_name`, `web.item_brand` and `web.item_category` dimensions.

Users: users, total users and returning users, as GA4 counts them for a whole day, a Monday-to-Sunday week or a calendar month, by channel group and for the whole property. A person who visits on two days is one user, so users are never added up across days or channels: any other span has no value, and a new `not_by_period` warning says why.

Migration 0066 adds the four tables, with row level security. The demo store has all of it.
