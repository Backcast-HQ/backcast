---
"@backcast/db": patch
---

Migration 0049: `drop_expired_partition` refuses a `wh.crm_deals` partition, whoever calls it, so HubSpot deals are kept whole under data retention in the database as well as in the retention job.
