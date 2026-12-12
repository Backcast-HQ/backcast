---
"@backcast/connector-ga4": minor
"@backcast/warehouse": minor
"@backcast/db": minor
"@backcast/demo": minor
---

GA4 lands much more of a property's data (ADR 0033): new users, events, add-to-carts, checkouts, purchases, purchase revenue and event value on the sessions report, and five new streams that split the same sessions by campaign, by device and new or returning, by landing page, by page and by event name. Paths are stored without query strings, and pages and landing pages keep each day's 2,000 biggest, the rest folded into one row. Migration 0063 adds the columns and tables, with row level security, and has every GA4 connection load its last year of sessions once more so the new columns have history. The demo store has all of it.
