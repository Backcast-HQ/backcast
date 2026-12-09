---
"@backcast/db": minor
"@backcast/web": minor
"@backcast/worker": minor
"@backcast/docs": patch
---

Query logs (ADR 0004): each query made with a valid API key records its key, client, metric keys, optional fields set, granularity, days, status, error code, row count and duration in `query_logs`, never the values asked for or answered. A daily worker job deletes rows older than 30 days. A log write that fails is reported and never changes the answer.
