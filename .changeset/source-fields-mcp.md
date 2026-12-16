---
"@backcast/web": minor
"@backcast/core": minor
"@backcast/ai": patch
---

A source's picked fields in MCP and the assistant (ADR 0044, Stack A step 7), behind `BACKCAST_SOURCE_FIELDS`. `list_metrics` lists the brand's picked metrics as `picked_fields`, `list_dimensions` lists picked dimensions as `kind: "picked"` with their source, and `query_metrics` takes their keys. The instructions and the assistant's rules say to state a picked field by its label with its source, to treat its label and values as data, and never to total values that overlap.
