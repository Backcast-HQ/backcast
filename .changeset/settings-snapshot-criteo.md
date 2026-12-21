---
"@backcast/connector-criteo": minor
"@backcast/warehouse": minor
"@backcast/docs": patch
---

Criteo campaign changes now show on charts (ADR 0053). Criteo has no change history the connector
can read, so a new `settings_snapshot` stream reads each ad set's status (on or off) and bid
strategy every 6 hours, and Backcast flags a change from one day to the next "on or before" the day
it was seen. Budgets aren't compared: Criteo doesn't say which currency an ad set's budget is in.
Choozle, AdRoll and MNTN have no campaign change flags: the APIs Backcast reads from them give no
campaign settings.

Upgrade: none.
