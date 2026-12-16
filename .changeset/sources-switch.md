---
"@backcast/core": minor
"@backcast/semantic": minor
"@backcast/ai": minor
"@backcast/web": minor
---

Metrics by source for everyone (ADR 0042, step 9). Backcast never adds two sources together on its own: every metric reads one source, named in its key (`spend@meta-ads`, `revenue@shopify`), and the only numbers across sources are custom metrics your team builds or picks from a template on the Fields page (ADR 0045). `BACKCAST_SOURCED_METRICS` is gone.

**For API key holders:** `/v1` isn't published yet (releases are 0.x), so this changes without a new version. A query with a metric key that names no source, such as `spend`, is now refused: `400 source_required`, with `sources` listing the keys the brand has for each one, such as `{ "spend": ["spend@google-ads", "spend@meta-ads"] }`. Ask for each metric on its source, or for a custom metric (`metric.<key>`). `revenue_scope` is ignored for this release and then removed: the source says whose revenue it is. MCP's `query_metrics` refuses the same way, and `list_metrics` without a `brand_id` says every key needs a source and a brand.

Targets on efforts keep their bare keys, which mean the efforts' own campaigns across their platforms; they're never refused.

Upgrade: bare metric keys are refused. Self-hosters: remove `BACKCAST_SOURCED_METRICS` from your environment (it's ignored). Saved reports and targets on a metric without its source show "Pick a metric" or aren't measured (`source_required`) until someone picks the metric on its source or a custom metric. API and MCP users: every key in `POST /v1/query` and `query_metrics` must name its source (`spend@meta-ads`) or be a custom metric (`metric.<key>`); a bare key is a `400` with the code `source_required` and, in `sources`, the keys to ask for instead. Call `list_metrics` with a `brand_id` for each brand's keys. Saved calls, scripts and dashboards outside Backcast that send bare keys must be changed before you upgrade.
