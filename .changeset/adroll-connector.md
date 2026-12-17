---
"@backcast/connector-adroll": minor
"@backcast/warehouse": minor
"@backcast/db": minor
"@backcast/goals": minor
"@backcast/web": minor
"@backcast/worker": minor
"@backcast/semantic": minor
"@backcast/core": minor
"@backcast/docs": minor
---

Add the AdRoll connector: daily campaign spend, impressions, clicks and conversions per
advertisable, from AdRoll's GraphQL reporting API, in UTC days and the advertisable's own currency.
Workspaces can add AdRoll apps under Integrations and connect advertisables by signing in with
AdRoll (from a brand, or once for the workspace with its advertisables mapped to brands) or pasting
a refresh token. AdRoll's single-use refresh tokens are replaced on every renewal and saved before
use. Click-through and view-through conversions stay two separate actions, never added together;
click-through conversions are AdRoll's purchases. Every metric reads AdRoll as its own source
(`spend@adroll`, `ad_conversions@adroll`), and the Channel field template counts it as
programmatic.
