---
"@backcast/worker": minor
---

The worker now runs the Shopify, Google Ads, Meta Ads, GA4, Search Console and Klaviyo connectors. A connection syncs once it has a working login and its account's time zone is recorded, which happens when it's connected. Sheets and CSV wait on a warehouse table for custom data. Shopify's orders stream, which feeds the Orders and AOV metrics, follows in its own change. Without `DATABASE_SYSTEM_URL` the worker now starts with syncs off rather than exiting.
