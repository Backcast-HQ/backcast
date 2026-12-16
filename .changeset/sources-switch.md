---
"@backcast/core": minor
"@backcast/semantic": minor
"@backcast/ai": minor
"@backcast/web": minor
---

Metrics by source for everyone (ADR 0042, step 9). Backcast never adds two sources together on its own: every metric reads one source, named in its key (`spend@meta-ads`, `revenue@shopify`), and the only totals across sources are blends your team builds or accepts. `BACKCAST_SOURCED_METRICS` is gone. As an install starts, each brand's saved reports and targets are moved over once, as Backcast: a metric that read one source now names it, and one that added several shows them side by side with the blend that would add them back up offered in its place.

**For API key holders:** `/v1` isn't published yet (releases are 0.x), so this changes without a new version. A query with a metric key that names no source, such as `spend`, is now refused: `400 source_required`, with `sources` listing the keys the brand has for each one, such as `{ "spend": ["spend@google-ads", "spend@meta-ads"] }`. Ask for each metric on its source, or for a blend (`blend.total_ad_spend`). `revenue_scope` is ignored for this release and then removed: the source says whose revenue it is. MCP's `query_metrics` refuses the same way, and `list_metrics` without a `brand_id` says every key needs a source and a brand.

Custom metrics and a source's picked fields no longer need `BACKCAST_SOURCED_METRICS`: they follow only their own settings, `BACKCAST_CUSTOM_METRICS` and `BACKCAST_SOURCE_FIELDS`, both on by default. Targets on efforts keep their bare keys, which mean the efforts' own campaigns across their platforms; they're never refused.

Upgrade: bare metric keys are refused. Self-hosters: remove `BACKCAST_SOURCED_METRICS` from your environment (it's ignored; there's no way to turn metrics by source off), and give the web app `DATABASE_SYSTEM_URL` so saved reports, targets and Dashboards move to sources when it starts. Back up first: the move rewrites saved reports and targets, recorded as Backcast's in their history. Until a team accepts the blends offered on the Fields page, a total that added sources shows each source side by side, and a target on one isn't measured (`source_required`). API and MCP users: every key in `POST /v1/query` and `query_metrics` must name its source (`spend@meta-ads`) or be a blend (`blend.<key>`); a bare key is a `400` with the code `source_required` and, in `sources`, the keys to ask for instead. Call `list_metrics` with a `brand_id` for each brand's keys. Saved calls, scripts and dashboards outside Backcast that send bare keys must be changed before you upgrade.
