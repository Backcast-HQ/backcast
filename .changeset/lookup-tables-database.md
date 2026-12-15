---
"@backcast/core": minor
"@backcast/db": minor
---

Lookup tables in the database (ADR 0043, step 3): migration 0085 adds lookups, their entries and their change log, with the schemas and helpers to make, save whole, archive, restore and delete them. Each lookup names the values of one dimension of one source, and its key shares the brand's custom field keys. Nothing reads them yet, and they stay behind `BACKCAST_LOOKUP_TABLES`.
