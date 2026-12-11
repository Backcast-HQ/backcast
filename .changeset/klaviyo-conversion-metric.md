---
"@backcast/connector-klaviyo": patch
"@backcast/db": patch
"@backcast/web": patch
---

A Klaviyo connection's conversion metric can now be chosen. Owners and admins use **Conversion metric** on the connection to pick from the account's own metrics. Until now, an account without a "Placed Order" metric couldn't sync at all. Changing the metric reads the connection's history again. When such an account's sync is refused, its card links to the choice.

Upgrade: none.
