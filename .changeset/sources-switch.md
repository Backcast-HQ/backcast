---
"@backcast/core": minor
"@backcast/semantic": minor
"@backcast/ai": minor
"@backcast/web": minor
---

Metrics by source for everyone (ADR 0042, step 9). Backcast never adds two sources together on its own: every metric reads one source, named in its key (`spend@meta-ads`, `revenue@shopify`), and the only totals across sources are blends your team builds or accepts. `BACKCAST_SOURCED_METRICS` is gone. As an install starts, each brand's saved reports and targets are moved over once, as Backcast: a metric that read one source now names it, and one that added several shows them side by side with the blend that would add them back up offered in its place.

**For API key holders:** `/v1` isn't published yet (releases are 0.x), so this changes without a new version. A query with a metric key that names no source, such as `spend`, is now refused: `400 source_required`, with `sources` listing the keys the brand has for each one, such as `{ "spend": ["spend@google-ads", "spend@meta-ads"] }`. Ask for each metric on its source, or for a blend (`blend.total_ad_spend`). `revenue_scope` is ignored for this release and then removed: the source says whose revenue it is. MCP's `query_metrics` refuses the same way, and `list_metrics` without a `brand_id` says every key needs a source and a brand.
