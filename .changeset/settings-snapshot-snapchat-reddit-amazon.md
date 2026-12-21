---
"@backcast/connector-snapchat-ads": minor
"@backcast/connector-reddit-ads": minor
"@backcast/connector-amazon-ads": minor
"@backcast/warehouse": minor
"@backcast/docs": patch
---

Snapchat Ads, Reddit Ads and Amazon Ads campaign changes now show on charts (ADR 0053). None of
them has a change history the connector can read, so each gains a `settings_snapshot` stream,
read every 6 hours, and Backcast flags a change from one day to the next "on or before" the day
it was seen:

- **Snapchat Ads**: each campaign's status, and each ad squad's status, daily budget and bid
  strategy.
- **Reddit Ads**: each campaign's and ad group's status and daily budget, and each ad group's bid
  strategy.
- **Amazon Ads**: each Sponsored Products campaign's status and daily budget, and each ad group's
  status.

Upgrade: none.
