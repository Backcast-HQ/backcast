---
"@backcast/core": minor
"@backcast/db": minor
"@backcast/demo": minor
"@backcast/web": minor
---

Lookups in reports and MCP (ADR 0043, step 7), behind `BACKCAST_LOOKUP_TABLES`: a report's breakdown and filter pickers list the brand's lookups under their source ("Funnel step · Google Analytics 4, from Event"), every report view, CSV and share page names them, a lookup a report or saved version reads can only be archived, and MCP's `list_dimensions` lists lookups with `kind: "lookup"` and the source, dimension and entry count they name. The demo brand gains an invented lookup naming its GA4 funnel events.
