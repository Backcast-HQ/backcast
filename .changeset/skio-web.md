---
"@backcast/web": minor
"@backcast/docs": patch
---

Connect Skio, in beta (ADR 0057, issue #350). Paste a store's Skio API token under **Add a connection**; the token's one store is listed to pick, and the connection counts the brand's reporting days. The setup says plainly that a Skio token can change subscriptions, since Skio has no read-only tokens, and that Backcast only reads with it. Integrations has a Skio row, and the docs have a row in the connector table and on the platform apps page.

Upgrade: none.
