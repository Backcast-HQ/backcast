---
"@backcast/connector-google-ads": minor
"@backcast/warehouse": minor
"@backcast/semantic": minor
"@backcast/docs": patch
---

Google Ads campaign changes no longer go missing when the login can't read the account's change
history (ADR 0053). A new `settings_snapshot` stream reads each campaign's status, daily budget
(only a daily one), and each ad group's status, every 6 hours. Backcast
compares one day's with the day before's only while the change history is refused, as it does for
Meta, so a connection never gets both, and each change is flagged "on or before" the day it was
seen. The query API's `change_log_unavailable` warning now says `fallback: snapshot` for Google.

Upgrade: none.
