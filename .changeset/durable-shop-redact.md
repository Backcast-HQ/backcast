---
"@backcast/web": minor
"@backcast/worker": minor
"@backcast/db": minor
"@backcast/docs": patch
---

Shopify shop/redact requests can no longer be lost to a restart. The webhook saves the request before it answers Shopify (and answers with an error, so Shopify retries, if it can't), and the worker carries it out as a `shopify.redact` job, retried with backoff. A `shopify.redact_sweep` job every 15 minutes sends any request not yet done again, and logs at error level those still not done after a day. Each request records whether everything was erased or something was kept for a person to review.

Migration `0023_shopify_redactions` adds `shopify_redactions`, with row level security. `@backcast/db` adds `recordShopRedaction`, `shopRedaction`, `finishShopRedaction`, `createShopRedactQueue`, `sendShopRedaction` and `SystemDatabase.pendingShopRedactions`. The worker needs `DATABASE_SYSTEM_URL` for these jobs, as for syncs.
