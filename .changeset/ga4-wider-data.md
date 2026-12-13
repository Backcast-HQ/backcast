---
"@backcast/connector-ga4": minor
"@backcast/warehouse": minor
"@backcast/db": minor
"@backcast/demo": minor
"@backcast/core": minor
"@backcast/reporting": minor
"@backcast/semantic": minor
"@backcast/ui": minor
"@backcast/web": minor
---

GA4 loads and reports much more of a property's data (ADR 0033).

The sessions report adds new users, events, add-to-carts, checkouts, purchases, purchase revenue and event value, and five new streams split the same sessions by campaign, by device and new or returning, by landing page, by page and by event name. Paths are stored without query strings, and pages and landing pages keep each day's 2,000 biggest, with the rest folded into one row. Migration 0063 adds the columns and tables, with row level security, and has every GA4 connection load its last year of sessions again so the new columns have history.

New metrics: new users, events, add-to-carts, checkouts, site purchases, purchase revenue and event value, with bounce rate, average engagement time per session, views and events per session, add-to-cart, checkout, site conversion and cart-to-purchase rates, average purchase value, revenue per session and new user share. Funnel rates count only sessions on rows that report the funnel, so days loaded before this release don't pull them down. Times show as minutes and seconds.

Queries and reports group and filter by `web.campaign`, `web.device`, `web.new_vs_returning`, `web.landing_page`, `web.page` and `web.event_name`, read only when a query asks for them. A filter value, in a query, a report module or a report control, can now be up to 500 characters, for long page paths. The demo store has all of it.
