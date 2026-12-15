---
"@backcast/core": minor
"@backcast/db": minor
"@backcast/docs": patch
---

Storage for every source's own fields (ADR 0044, Stack A step 2). Migration 0087 adds `connection_field_picks`, the fields a team picked on a connection with their status and cadence, and two long warehouse tables they land in: `wh.picked_daily` (partitioned by month, one metric's value per pick, dimension values, day or `distinct` period) and `wh.picked_record_fields` (picked attributes of a record stream's records). Each carries `workspace_id` with Row Level Security forced, and goes with its connection. `@backcast/core` gains the pick's shapes (`FieldPickFields`) and the keys picked fields are asked for by (`<provider>.<field>`, `field.<field>@<source>`); `@backcast/db` gains helpers that save, pause, resume and remove picks, keeping the connection's config `picks` in step, and record each catalog read. Nothing writes picks yet: the Fields page does in a later step, behind `BACKCAST_SOURCE_FIELDS`.
