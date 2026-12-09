---
"@backcast/web": minor
"@backcast/worker": minor
"@backcast/db": minor
"@backcast/docs": patch
---

Shopify shop/redact requests can no longer be lost to a restart. The webhook saves the request before it answers Shopify (and answers with an error, so Shopify retries, if it can't), and the worker carries it out as a `shopify.redact` job, retried with backoff. When Shopify can't say whether a token is revoked (an outage), the job tries again for up to a day before leaving that login for review. A `shopify.redact_sweep` job every 15 minutes sends any request not yet done again, however old, and logs at error level those still not done after a day. Each request records whether everything was erased or something was kept for a person to review.

Migration `0023_shopify_redactions` adds `shopify_redactions`, with row level security. `@backcast/db` adds `recordShopRedaction`, `shopRedaction`, `finishShopRedaction`, `createShopRedactQueue`, `sendShopRedaction` and `SystemDatabase.pendingShopRedactions`. The sweep needs `DATABASE_SYSTEM_URL` on the worker; the job itself runs without it.
