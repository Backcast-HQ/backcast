---
"@backcast/core": minor
"@backcast/semantic": minor
"@backcast/ui": minor
"@backcast/web": minor
---

GA4's wider data is queryable (ADR 0033): new users, events, add-to-carts, checkouts, site purchases, purchase revenue and event value, with bounce rate, average engagement time per session, views and events per session, add-to-cart, checkout, site conversion and cart-to-purchase rates, average purchase value, revenue per session and new user share. Queries group and filter by `web.campaign`, `web.device`, `web.new_vs_returning`, `web.landing_page`, `web.page` and `web.event_name`, read from GA4's re-cuts only when asked. A filter value can be up to 500 characters, for long page paths. Metrics gain a `seconds` unit, shown as minutes and seconds.
