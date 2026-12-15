---
"@backcast/core": minor
"@backcast/semantic": minor
"@backcast/web": minor
---

Fields read any dimension (ADR 0043, step 1), behind `BACKCAST_LOOKUP_TABLES`. A custom dimension's rules can read any dimension of any source, such as `web.page` or `order.utm_source`, together with campaign fields and other fields, and a rule can answer a field's whole value as it is. A field is evaluated per row: on a source that doesn't carry a dimension, a condition on it isn't met and the next rule is tried, so each source groups by what it carries, and one carrying none of the field's reads falls to its fallback. Each metric still reads its own source; nothing is added across sources. Distinct counts and stored-period measures don't split by a field, so no one is counted twice. Fields over campaigns answer as before while the flag is off.
