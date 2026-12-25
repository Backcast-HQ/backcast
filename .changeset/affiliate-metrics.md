---
"@backcast/core": minor
"@backcast/semantic": minor
"@backcast/web": patch
"@backcast/docs": patch
---

Affiliate metrics (ADR 0056), each Impact.com's own (`affiliate_sales@impact`): `affiliate_actions`, `affiliate_sales` and `affiliate_commission`, which count pending and approved actions and never reversed ones, and the ratios of sums `affiliate_commission_rate` and `affiliate_return_on_commission`. Split them by `affiliate.partner` (a partner's latest name) or `affiliate.state` (`pending` or `approved`). A day the connection synced with no actions reads 0. `affiliate_clicks` and `affiliate_conversion_rate` are in the catalog with no source yet. Affiliate sales are never added to revenue, and commission never to spend or ROAS. The generated metric reference gains an Affiliate page, and the API docs, OpenAPI, and the assistant's and MCP server's tool descriptions name the new breakdowns.

Upgrade: none.
