---
"@backcast/connector-microsoft-ads": minor
"@backcast/connector-linkedin-ads": minor
"@backcast/connector-pinterest-ads": minor
"@backcast/warehouse": minor
"@backcast/docs": patch
---

Microsoft Advertising, LinkedIn Ads and Pinterest Ads campaign changes now show on charts (ADR
0053). None of them has a change history the connector can read, so each gains a
`settings_snapshot` stream, read every 6 hours, and Backcast flags a change from one day to the
next "on or before" the day it was seen:

- **Microsoft Advertising**: each campaign's status and daily budget, and each ad group's status
  and bid strategy.
- **LinkedIn Ads**: each campaign's status and daily budget (LinkedIn has no ad groups).
- **Pinterest Ads**: each campaign's status and, under campaign budget optimization, daily budget;
  each ad group's status, daily budget and bid strategy.

Upgrade: none.
