---
"@backcast/core": minor
"@backcast/semantic": minor
---

Lookups in queries (ADR 0043, step 4), behind `BACKCAST_LOOKUP_TABLES`: `group_by` and `filter` take a lookup's key, and its own source's rows are named by its entries, ignoring case and surrounding spaces, with the raw value, a fixed name or nothing for a value it has no entry for. Another source's metric answers null with `not_by_dimension`, a bare key's other platforms are left out and named, and the response lists each lookup used in `meta.lookups`, with the raw values in the answer that had no name. Every custom dimension rule changes too: "is", "is not", "is one of" and "is none of" now ignore surrounding spaces as well as case, on both sides, so a value with a stray space matches a rule typed without it. Stored-period metrics such as reach follow the same rules: another platform is left out and named.
