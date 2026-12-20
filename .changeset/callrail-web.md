---
"@backcast/web": minor
"@backcast/db": minor
"@backcast/docs": patch
---

CallRail can be connected, in beta (ADR 0049): paste a CallRail user's API key, pick the brand's company from every company the key reaches, and the worker syncs its calls and form submissions on the brand's days, with values in the brand's reporting currency. A key whose user can't use CallRail's API is refused when connecting. On the Conversions page, a brand counting leads with a CallRail connection chooses which calls (every inbound call, first-time callers, answered calls from first-time callers, or calls marked Good lead) and which form submissions (every one, a visitor's first, or those marked Good lead) count as its leads, `leads@callrail`, never added to GA4's. CallRail joins Integrations, the connector table and the docs.

Upgrade: none.
