---
"@backcast/connector-hubspot": patch
"@backcast/db": patch
"@backcast/warehouse": patch
---

Data retention (ADR 0025) keeps HubSpot deals whole. The daily job never drops `wh.crm_deals` partitions, and deal loads take no floor, so a deal created before the limit and won later still counts, and no win leaves a month that is still kept. HubSpot deal rows in raw are now dated by the deal's last change, with its creation instant beside them, so raw's limit never drops a deal that is still changing.
