---
"@backcast/core": minor
"@backcast/semantic": minor
"@backcast/web": minor
---

GA4's items and users are queryable (ADR 0033): items viewed, added to cart, checked out and purchased, item revenue and item view-to-purchase rate, by the new `web.item_name`, `web.item_brand` and `web.item_category` dimensions; and users, total users and returning users, read from GA4's own count for exactly a day, a Monday-to-Sunday week or a calendar month, by channel group. Any other span has no value and a new `not_by_period` warning says why, since a person on two days is one user.
