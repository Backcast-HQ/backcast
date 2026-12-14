---
"@backcast/core": minor
"@backcast/semantic": minor
"@backcast/web": minor
---

Sources in query answers (ADR 0042, step 3), behind `BACKCAST_SOURCED_METRICS`: `meta.sources` names each source a sourced query read and its connections, `group_by` and `filter` take `connection`, bare keys warn `source_required` with the sourced keys the brand has for them, and a sourced key for a platform that never reports the column, such as `thruplays@google-ads`, is refused.
