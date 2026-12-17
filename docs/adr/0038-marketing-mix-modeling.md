# 0038. Marketing mix modeling as an optional module

- Status: Proposed
- Amends: [0002](0002-warehouse.md) (backfills of ad spend and Shopify orders reach three years,
  not twelve months; a fourth schema, `ref`, beside `raw`, `wh` and `agg`),
  [0001](0001-tenancy-and-rls.md) (`ref.holidays` joins the appendix of tables without
  `workspace_id`), [0008](0008-jobs.md) (a fit job and its own fair dispatch),
  [0009](0009-semantic-layer-and-query-api.md) (an interval beside a value, and two warnings),
  [0019](0019-reports-and-the-report-builder.md) (a core service for fits on `CoreServices`, as
  [0030](0030-operate-as.md) added `sessions`), [0024](0024-ai-assistant.md) (the number checker
  reads an interval as one number), and [0025](0025-data-retention.md) (model runs sit outside the
  retention settings). Adds a source and metrics to the metric catalog
  ([0004](0004-core-data-model.md)). Amends AGENTS.md's "one Docker image", "twelve on backfill"
  and "Warehouse schemas" lines, which the maintainer rewords separately.
- Follows: [0042](0042-never-blend-sources.md) and [0045](0045-custom-metrics-replace-blends.md).
  A channel is a source, a team-made split of one, or a team's custom metric of spend over several
  sources. Backcast builds no channel field and folds no channels on its own.
- Date: 2026-12-13; revised 2026-12-14 for ADR 0042 and 2026-12-16 for ADR 0045
- Plan: [Marketing mix modeling in Backcast: investigation and plan](https://claude.ai/artifact/V7SwqT5wC3mwZQK9qwQy8w)

## Context

Agencies get asked what each channel really drove, not what each platform claims. Platform
attribution double counts (the `attribution_overlap` warning exists for that), and it can't see
what an ad did that no click recorded. Marketing mix modeling (MMM) answers from the totals
instead: it fits weekly revenue against weekly spend per channel, with lag and saturation, and
reports each channel's contribution with an interval.

### What Backcast already has

Paths are on main at 4c4dc277.

- **Spend by day and campaign** for Google, Meta, TikTok, LinkedIn and Choozle, in
  `wh.ad_campaign_daily` (`packages/db/migrations/0006_wh_ads/up.sql`), with each platform's own
  `campaign_type` on `wh.ad_campaigns` (Google's `advertising_channel_type`, the objective
  elsewhere).
- **Revenue and orders by day**, bucketed exactly into the brand's zone (`wh.shopify_sales`,
  `wh.shopify_orders`), with net or gross sales a per-query choice (`revenue_basis`,
  `packages/core/src/query.ts`) and new-customer revenue since ADR 0034.
- **A read path.** `queryMetrics` and `POST /v1/query` answer by week, convert currency at read,
  and take up to `MAX_QUERY_DAYS = 1096` days (`packages/core/src/query.ts:18`). Under ADR 0042
  spend is read per source (`spend@google-ads`). A team's custom dimension (ADR 0014) can split
  one source's campaigns by rules over `campaign_type` (`CAMPAIGN_KEYS`,
  `packages/semantic/src/fields.ts:34-39`), such as Google's VIDEO campaigns as YouTube, and a
  team's custom metric can add several sources' spend (ADR 0045), so channels need no schema
  change. Efforts' `channel` is too
  coarse for this: it puts all of Google under `paid_search`
  (`packages/goals/src/discover.ts:44-51`).
- **An approximate-value precedent.** #282 (ADR 0035) marked Google's impression share as
  approximate with an `approximate_bound` warning (`packages/core/src/query.ts:258-263`) and the
  `approximate` flag on a catalog rate, and #285 shows such values with "≈" in the app, so people
  see them marked and the AI never states them as exact.
- **A period precedent.** ADR 0002 stores a measure that can't be summed by day at its own period
  and answers it only where a result row covers exactly one stored period.

### What's missing

- **History.** A first sync reads 365 days (`STREAM_DEFAULTS.backfillDays`,
  `packages/connectors-sdk/src/define.ts:5-9`), and a backfill a person asks for is capped at 365
  (`BACKFILL_MAX_DAYS`, `packages/db/src/jobs.ts:315`, repeated in `apps/web/lib/backfill.ts:11`).
  MMM wants two to three years. Shopify past 60 days needs `read_all_orders`, which the connector
  already checks before a backfill (`needAllOrders`, `packages/connectors/shopify/src/index.ts:153`).
- **Controls.** No holiday calendar, promotion calendar or lift test is stored anywhere.
- **A runtime.** No Python in the repo, a Node-only image (`Dockerfile`), no compute job in the job
  list (`packages/db/src/jobs.ts:120-167`), and no job or query surface for plugins
  (`CoreServices`, `packages/plugin-api/src/index.ts:267`).

### Engines

PyMC-Marketing and Meridian are both Apache-2.0 and both work. Measured on one laptop CPU,
PyMC-Marketing installs in 628 MB against Meridian's 2.0 GB, fits 104 weeks of six channels in
6.6 s (with nutpie) against 14.4 s, has no TensorFlow dependency, takes lift tests as plain rows
(`add_lift_test_measurements`), and has a broader contributor base (63 active in the last year
against 26). Its cost is a moving API: 1.0 came out in August 2026. Robyn needs R and Python
together and has been quiet since mid-2025. The plan doc has the full comparison and sources.

## Decision

### The engine runs in an optional sidecar

- **PyMC-Marketing**, in a separate image, `backcast-mmm`: a small Python HTTP service the worker
  calls. Its source lives in `apps/mmm`, AGPL-3.0-only like the rest of the core. PyMC-Marketing
  stays an Apache-2.0 dependency, compatible with AGPLv3 either way.
- **Pinned per run.** Each image release pins one PyMC-Marketing version and its PyMC, PyTensor
  and nutpie versions. Every run records the engine, its version and the image's version, so a
  result can be traced to the code that made it, and an engine upgrade shows on the next run as a
  version change, never silently.
- **It holds no credentials.** No database role, no connector or provider key, no storage key. It
  receives an input table and returns summary tables and a fitted file, and keeps nothing once the
  worker has collected them. It's reached only on the install's private network; a sidecar run
  elsewhere can require a shared token (`BACKCAST_MMM_TOKEN`), which grants nothing but fitting.
- **Its contract.** `GET /v1/health` (image version, engine version), `POST /v1/fits` (start a fit;
  returns an id), `GET /v1/fits/{id}` (status), `GET /v1/fits/{id}/result` (the summary tables),
  `GET /v1/fits/{id}/file` (the fitted model, NetCDF), `DELETE /v1/fits/{id}`, and, from version 2,
  `POST /v1/optimize` (a budget split from a fitted file). Request and response shapes are Zod
  schemas in `packages/core`; the JSON Schema generated from them is the Python side's contract,
  checked in CI.
- **A second image.** This amends AGENTS.md's "one Docker image that runs as web or worker": the
  main image stays the only one an install needs, and `backcast-mmm` is an optional second image,
  released by the same workflow under the same version tag. Compose runs it under an `mmm`
  profile, so `docker compose up` doesn't start it. The quick-start image doesn't include it. The
  maintainer applies the AGENTS.md wording change separately.

### Three switches, all off by default

MMM is off until three separate choices turn it on, and its numbers never replace measured ones.

| Switch        | Stored in                                  | Who flips it                    | While it's off                                                                                                                  |
| ------------- | ------------------------------------------ | ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| Install       | `BACKCAST_MMM_URL`, read by web and worker | Whoever runs the server         | The feature doesn't exist: no menu item, setting or prompt, and modeled metrics are left out of every metric list.              |
| Brand         | `mmm_models.enabled`, one row per brand    | An owner or admin               | The brand never runs a fit and reads no modeled figures. Its runs stay for the record.                                          |
| Publish a run | `mmm_models.published_run_id`              | An owner or admin, one run each | A finished run is visible only on the model's own page. Only the published run reaches reports, the API, MCP and the assistant. |

- **Install.** `BACKCAST_MMM_URL` set on both web and worker, like the retention settings (ADR
  0025): each reads its own. The settings page shows the sidecar's health and versions. It says
  where the sidecar runs, not whether a finished feature is shown: an install without a sidecar
  has nothing to fit with. There is no other feature switch (ADR 0045).
- **Brand.** Turning a brand on is where an owner or admin picks the KPI and the channels, and
  sees the data check before any fit ("9 months of spend: a model needs at least 52 weeks").
  Turning it off hides the brand's modeled data everywhere; runs, results and the published
  pointer stay, so turning it back on restores what was published.
- **Publish.** A person chooses a finished run that passed its checks (Honesty rules, below) and
  publishes it. It's the same rule as AI output: a draft until a person accepts it. Publishing
  another run replaces the published one in a single update of the pointer, and unpublishing
  clears it. `mmm_models.published_by` and `published_at` record the latest choice. The run page
  compares a candidate with the published run, channel by channel, before the button.
- **Refits change nothing until published.** A refit, whether a person's or a scheduled one on the
  hosted platform, makes a new run. Nothing a reader sees moves until someone publishes it. No
  plugin and no job can publish.
- **Nothing in existing reports changes on publish.** No measured metric's definition or value
  changes, whether MMM is on or off. No dashboard tile, Overview, target or existing report module
  starts showing modeled figures; they appear only in modules someone adds, labeled with the run's
  date and interval. Targets can't be set on modeled metrics.
- **One schema on every install.** The tables below are created by the normal migrations
  everywhere and stay empty where MMM is off, so upgrades, tests and support never depend on
  whether the sidecar is installed.

### Input

- **Built by the worker, through the semantic layer.** The fit job reads the brand's data with
  `queryMetrics` as an internal reader for that brand, so no new SQL reads the warehouse and
  amounts arrive converted to the brand's currency with the catalog's rules.
- **Weekly by default**, on the query API's Monday weeks, complete weeks only. Daily grain is a
  model setting, off in version 1.
- **Channels come from sources, or from what the team built.** Backcast never builds a channel
  field and never folds channels together (ADR 0042). By default each ad source the brand has is
  one channel, its spend read as `spend@<source>`: Google Ads, Meta Ads, TikTok Ads and so on. When
  turning the brand on, an owner or admin can instead choose:
  - **a field the team made** (a custom dimension, ADR 0014) to split a source's campaigns, such
    as Google's SEARCH, PERFORMANCE_MAX and VIDEO campaigns. Each channel is then one source and
    one value of that field. A field value that covers campaigns of two sources makes two
    channels, one per source, never one. Campaigns with no value are their source's "(not set)"
    channel, labeled with the source.
  - **a custom metric the team made** (ADR 0045) that adds spend over several sources, asked for
    as `metric.<key>`, to model them as one channel, such as Meta and TikTok as "Paid social". The
    model page names the sources it reads (`meta.metrics[].sources`) and who made it. Only a
    custom metric that adds spend qualifies; one that divides or filters is refused as a channel.
    A channel template on the Fields page (the Channel field template, `FIELD_TEMPLATES`) is a
    starting point a person saves as their own field, never something the model applies.
- **Small channels are flagged, never folded.** A channel under 3% of the window's spend (a model
  setting) is flagged in the data check before any fit. A person decides: keep it, leave it out,
  or add it to another in a custom metric on the Fields page. Nothing folds into "Other". Spend left out is
  listed on the run page, so a reader sees what the model didn't read.
- **The KPI** is one of `net_sales` (`revenue`, net basis, the default), `gross_sales`, `orders`
  or `new_customer_revenue`.
- **Controls** in version 1: the brand's holidays, trend and seasonality. Version 2 adds the
  promotion calendar, a sheet's column (`custom.<key>@<connection>`, ADR 0015 and 0044) and any of
  the brand's custom metrics (`metric.<key>@<source>` or `metric.<key>`, ADR 0045), so a promotion
  sheet a team already keeps can be a control.
- **Missing is never filled in.** AGENTS.md's "no rows means no data" holds, decided per source as
  ADR 0009 does: a day a connection reported, with no rows for a channel, is 0 for that channel;
  a day the connection hasn't covered is missing. The window runs from the latest of each
  included connection's earliest loaded day and the KPI's, through the last complete week, at
  most 156 weeks (inside `MAX_QUERY_DAYS`). Inside it, every week must be covered by every
  included connection: a gap (a `sync_behind` warning, or a week a connection never loaded) or a
  `missing_fx_rate` warning refuses the run with that reason, rather than reading the gap as zero
  spend. A connection that stopped for good is left out of the next run's channels by a person,
  not by the builder.
- **Snapshot and hash.** The exact input table (weeks, channels, spend, KPI, controls) is stored
  on the run as canonical JSON with its SHA-256, so the fit can be reproduced and a refit can be
  skipped when neither the input nor the model's settings changed. Tens of kilobytes a run.
  Restatements never change a stored run; retention is below.

### Data-model changes

Migration numbers are assigned by the maintainer when each lands. Every table except
`ref.holidays` carries `workspace_id` with RLS, foreign keys within the workspace, and up and down
migration tests (ADR 0005).

#### Three years of history

- `BACKFILL_MAX_DAYS` becomes 1096 in `packages/db` and its copy in `apps/web`.
- The spend streams that write `wh.ad_campaign_daily` (Google Ads, Meta Ads, TikTok Ads, LinkedIn
  Ads, Choozle) and Shopify's orders and sales streams declare `backfillDays: 1096`, where the
  platform keeps that much. Each connector PR checks its platform's limit against the docs and a
  recorded response and declares less where the platform keeps less (Meta keeps 37 months). The
  connector SDK's default stays 365; its schema already allows up to 3660.
- This amends ADR 0002's "Backfills use 12 months" and AGENTS.md's "twelve on backfill" for these
  streams. Other streams keep their current `backfillDays`.
- It ships first and on its own: it's useful for year-over-year reports, and brands need the
  months of history before a model can say much.

#### Holidays

`ref.holidays`, in a new `ref` schema for reference data shared by every workspace. It's a
fourth schema beside `raw`, `wh` and `agg` (amending ADR 0002's three and AGENTS.md's
"Warehouse schemas" line): calendars aren't connector output, cleaned facts or rollups, and
later reference data (country lists, public calendars) has a home that isn't the warehouse.

| Column    | Type      | Notes                                                           |
| --------- | --------- | --------------------------------------------------------------- |
| `country` | `char(2)` | ISO 3166-1 alpha-2                                              |
| `date`    | `date`    |                                                                 |
| `name`    | `text`    | English, up to 100 characters                                   |
| `kind`    | `text`    | `public`, `observance` or `retail` (Black Friday, Cyber Monday) |
| `source`  | `text`    | The dataset and version it came from                            |

Primary key (`country`, `date`, `name`). Read-only to `backcast_app` through a select-only policy
and grant, like `wh.fx_rates`, and listed in ADR 0001's appendix. A yearly system job,
`holidays.refresh`, fills ten years back and two ahead from a maintained open dataset chosen in
the build PR, whose license is checked there. The worker schedules it only while
`BACKCAST_MMM_URL` is set, so an install without the sidecar fetches nothing and the table stays
empty. `mmm_models.holiday_country` picks the country,
defaulting to the country with most of the brand's Shopify orders (`geo.country`, ADR 0031).

#### Promotions

`promotions`, a brand's promotion calendar, entered in the app:

| Column                     | Type                 | Notes                                                        |
| -------------------------- | -------------------- | ------------------------------------------------------------ |
| `workspace_id`             | `uuid`               |                                                              |
| `id`                       | `uuid`               |                                                              |
| `brand_id`                 | `uuid`               | Deleted with the brand                                       |
| `name`                     | `text`               | Up to 200 characters                                         |
| `kind`                     | `text`               | `sitewide_sale`, `product_launch`, `price_change` or `other` |
| `starts_on`                | `date`               | In the brand's zone                                          |
| `ends_on`                  | `date`               | Inclusive, on or after `starts_on`                           |
| `depth_percent`            | `numeric(5,2)`, null | A sale's discount, 0 to 100, when there is one               |
| `created_by`               | `uuid`, null         | Null once that member leaves                                 |
| `created_at`, `updated_at` | `timestamptz`        |                                                              |

Owners and admins edit it; members read it. The input builder turns it into the share of each
week's days on promotion and the mean depth over those days.

#### Lift tests

`lift_tests`, measured incrementality a team already has, as calibration:

| Column                           | Type            | Notes                                                                |
| -------------------------------- | --------------- | -------------------------------------------------------------------- |
| `workspace_id`, `id`, `brand_id` | `uuid`          |                                                                      |
| `channel`                        | `text`          | A channel's key: a source, a source and field value, a custom metric |
| `starts_on`, `ends_on`           | `date`          | The test's period                                                    |
| `kpi`                            | `text`          | The model KPIs above; only tests on the model's KPI are used         |
| `spend`                          | `numeric(20,6)` | The channel's spend over the period without the change               |
| `spend_change`                   | `numeric(20,6)` | How much the test moved spend                                        |
| `outcome_change`                 | `numeric(20,6)` | The measured incremental KPI                                         |
| `outcome_low`, `outcome_high`    | `numeric(20,6)` | Its 90% interval; the sidecar derives the standard deviation         |
| `currency`                       | `char(3)`       | Of the amounts                                                       |
| `method`                         | `text`          | `platform_lift`, `geo_holdout` or `other`                            |
| `notes`                          | `text`, null    | Up to 1,000 characters                                               |
| `created_by`                     | `uuid`, null    | Null once that member leaves                                         |
| `created_at`, `updated_at`       | `timestamptz`   |                                                                      |

These map onto PyMC-Marketing's lift-test rows (channel, spend, spend change, outcome change,
sigma). The input builder converts a test's amounts into the run's currency with `wh.fx_rates`
at the test's middle day, the same rates the semantic layer uses. Optional, owners and admins
edit, and used from version 2.

#### Model tables

`mmm_models`, one per brand (unique on `workspace_id`, `brand_id`):

| Column                           | Notes                                                                                        |
| -------------------------------- | -------------------------------------------------------------------------------------------- |
| `workspace_id`, `id`, `brand_id` | Deleted with the brand                                                                       |
| `enabled`                        | `boolean`, default false: the brand switch                                                   |
| `enabled_by`, `enabled_at`       | The latest change of `enabled`                                                               |
| `kpi`                            | `net_sales` (default), `gross_sales`, `orders` or `new_customer_revenue`                     |
| `grain`                          | `week` (default) or `day`                                                                    |
| `channels`                       | `jsonb`: a team field to split sources by, and team custom metrics; empty: one per ad source |
| `min_channel_share`              | `numeric(4,3)`, default 0.03: below it a channel is flagged for a person, never folded       |
| `holiday_country`                | `char(2)`, null for none                                                                     |
| `controls`                       | `jsonb`: holidays, trend, seasonality, promotions, custom metric keys                        |
| `priors`                         | `jsonb`: per-channel overrides of the engine defaults; empty by default                      |
| `config_version`                 | `int`, raised on every change to the columns above it                                        |
| `published_run_id`               | `uuid`, null: the published run, which must be this model's and have passed its checks       |
| `published_by`, `published_at`   | The latest publish or unpublish                                                              |
| `created_at`, `updated_at`       |                                                                                              |

`mmm_runs`, one per fit:

| Column                                       | Notes                                                                                      |
| -------------------------------------------- | ------------------------------------------------------------------------------------------ |
| `workspace_id`, `id`, `model_id`, `brand_id` |                                                                                            |
| `config_version`, `config`                   | The model's settings as fit, `jsonb`, including channels and thresholds                    |
| `engine`, `engine_version`, `image_version`  | `pymc-marketing`, its pinned version, the sidecar image's version                          |
| `sampler`                                    | `jsonb`: sampler, chains, draws, tune, random seed                                         |
| `window_from`, `window_to`, `periods`        | The first and last day, and the number of weeks                                            |
| `currency`                                   | The brand's currency at fit time; every amount in the run is in it                         |
| `input`, `input_sha256`                      | The snapshot (`jsonb`) and its hash                                                        |
| `status`                                     | `queued`, `building`, `fitting`, `storing`, `succeeded`, `failed`, `refused` or `canceled` |
| `checks_passed`                              | `boolean`, null until `succeeded`: whether the diagnostics gate passed                     |
| `exploratory`                                | `boolean`: under 104 weeks                                                                 |
| `refusal`                                    | `text`, null: why a run was refused before fitting ("41 weeks of spend")                   |
| `error`                                      | `text`, null: the failure's class only, never a message from the data                      |
| `diagnostics`                                | `jsonb`: R-hat, effective sample size, divergences, holdout error, per-channel flags       |
| `file_uri`, `file_sha256`, `file_bytes`      | The fitted file, null until stored or after it's pruned                                    |
| `requested_by`, `requested_via`              | The member, or null with `plugin` for a hosted schedule                                    |
| `queued_at`, `started_at`, `finished_at`     |                                                                                            |

`mmm_channel_results`, per run, part, channel and period:

| Column                                                  | Notes                                                                                |
| ------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| `workspace_id`, `run_id`                                |                                                                                      |
| `part`                                                  | `channel`, `media` (the model's total, shown with its channels) or `baseline`        |
| `channel`                                               | The channel's key and label at fit time; empty for `media` and `baseline`            |
| `period`                                                | `week`, `last_52_weeks` or `window`                                                  |
| `period_from`, `period_to`                              | The period's first and last day                                                      |
| `spend`                                                 | `numeric(20,6)`: the input's spend for the part and period; null for `baseline`      |
| `contribution`, `contribution_low`, `contribution_high` | The posterior median and 90% interval of the KPI it drove                            |
| `marginal_roi`, `marginal_roi_low`, `marginal_roi_high` | For `channel` rows over `last_52_weeks` and `window`, from version 2; null elsewhere |

Primary key (`workspace_id`, `run_id`, `part`, `channel`, `period`, `period_from`). The total of
a part over a period is computed from the posterior draws in the sidecar, never by adding weeks'
or channels' bounds, because intervals don't add. That's why `media` and the two long periods are
stored rows of their own.

`mmm_response_curves`, from version 2, per run, channel and point: `workspace_id`, `run_id`,
`channel`, `point` (0 to 49), `weekly_spend` (`numeric(20,6)`, from zero to twice the channel's
highest weekly spend), `contribution`, `contribution_low`, `contribution_high`. The channel's
current weekly spend is its `last_52_weeks` spend over 52.

`mmm_scenarios`, a budget split and what the run predicts for it, each tied to one run:
`workspace_id`, `id`, `run_id`, `brand_id`, `name`, `kind` (`optimized`: a split the optimizer
chose, whether the core's call or a plugin's; `manual`: a split a person entered, which the run
predicts), `weekly_budget`, `weeks`, `allocation` (`jsonb`: per channel, spend and
any minimum and maximum), `contribution`, `contribution_low`, `contribution_high`, `created_by`,
`created_at`.

**Runs are immutable.** A run's `config`, `input`, sampler and versions never change after insert,
and once its status is `succeeded`, `failed`, `refused` or `canceled` nothing on it changes but
the file columns, which pruning clears. Results, curves and scenarios are insert-only: the app
role has no update grant on them, and a trigger refuses updates to a finished run. A re-run is a
new run, so any past answer can be reproduced and two runs compared.

**Retention.** Runs sit outside `BACKCAST_RAW_RETENTION_MONTHS` and `BACKCAST_WH_RETENTION_MONTHS`
(amending ADR 0025): a run is the model's output with the weekly input it was fit on, not the
warehouse, and dropping its oldest weeks would leave results nobody can reproduce. Instead an owner
or admin can delete a whole run that isn't published, which deletes its results, curves,
scenarios and file; deleting a brand deletes its runs. The retention docs page says that runs
keep weekly totals of spend and the KPI for as long as they exist, so a team with a keeping
policy deletes old runs too.

#### Fitted files

The worker downloads the fitted file from the sidecar and stores it under `BACKCAST_MMM_FILES`:
a directory on a volume (the default in Compose, beside the worker) or an `s3://` URL for an
S3-compatible store, whose keys live in the worker's environment, never the sidecar's. The run
records the URI, size and hash. A file is about 41 MB for a weekly model. Summaries are kept for
good; the worker keeps the files of the published run and the latest five runs per brand and
prunes the rest.

### Catalog and the query API

Modeled figures are a separate data set: the source **Modeled (MMM)**, with metrics of its own.
They read through the semantic layer like every metric, so dashboards, the API, MCP and the
assistant get one definition, but nothing measured reads them and they read nothing measured.

| Metric                 | Unit      | Read from                                                                 |
| ---------------------- | --------- | ------------------------------------------------------------------------- |
| `modeled_contribution` | The KPI's | `contribution` and its bounds                                             |
| `modeled_baseline`     | The KPI's | `contribution` of the `baseline` part                                     |
| `modeled_roi`          | ratio     | `contribution` and its bounds over the stored `spend`, computed at read   |
| `modeled_marginal_roi` | ratio     | `marginal_roi` and its bounds, a model estimate of the next unit of spend |

- **Only from the published run.** A brand with MMM on and a run published reads that run's rows.
  Otherwise the values are null with a `not_modeled` warning (`reason`: `not_installed`, `off` or
  `unpublished`). Modeled metrics are listed (`list_metrics`, report pickers) only for a brand
  with a published run, and never on an install without the sidecar.
- **The KPI's unit.** Contribution is currency for a revenue KPI and a count for `orders`. ROI is
  the KPI over spend: revenue per unit of currency, or orders per unit for an orders model. The
  `modeled` warning names the KPI, so a reader always knows which.
- **Spend from the run.** ROI divides by the spend the run was fit on, not today's warehouse
  spend, so a restatement after the fit can't change a published ROI. The rate is a ratio of the
  stored sums, computed at read; with spend fixed, its interval is the contribution's interval
  over spend, exactly.
- **Periods.** A value is answered only where a result row covers exactly one stored period (a
  week, the last 52 weeks, or the whole window), as ADR 0002 does for reach; anything else is null
  with `not_by_period`, whose `periods` gains `last_52_weeks` and `window`.
- **Dimensions.** Without a `group_by`, a query reads the `media` and `baseline` parts. With
  `group_by: "mmm.channel"`, a built-in breakdown only the Modeled source has, it reads the
  `channel` rows by their stored key and label, so a later field or custom metric edit doesn't relabel a
  published run, and `modeled_baseline` is null with
  `not_by_dimension`. Any other dimension is null with `not_by_dimension`.
- **Intervals.** `QueryRow` gains an optional `intervals` (`packages/core/src/query.ts:194-208`):
  for each metric with one, `{ low, high }` as exact decimal strings at 90%. Additive, so `/v1`
  isn't broken.
- **The `modeled` warning**, in the style of `approximate_bound` (#282, #285): `{ code: "modeled",
metric, run_id, kpi, window_from, window_to, published_at, exploratory }`. Every answer that
  holds a modeled value carries it, and every surface shows it: an estimate from a dated run, never
  a measurement.
- **Never mixed.** No catalog rate or formula combines a modeled metric with a measured one, and
  no total adds modeled contribution to platform-reported conversions or revenue.

### Honesty rules

- **A 90% interval, always.** Every modeled number is shown with its interval, never as a bare
  point. A contribution or ROI whose interval includes zero reads "can't tell", not a small
  number.
- **Diagnostics gate the results.** A run passes when the largest R-hat is at most 1.01, the
  smallest bulk effective sample size is at least 400, there are no divergent transitions, and the
  holdout error beats a seasonal-naive forecast (the same week a year earlier, scaled to the
  year's level) and stays under 25% MAPE. The holdout is the last 8 weeks, fit separately on the
  weeks before them; the results come from the fit on every week. A run that fails shows why, in
  plain words, and no numbers, and can't be published. The thresholds are set in one place in the
  core and stored with each run.
- **History floor.** Under 52 weeks the run is refused before fitting. From 52 to 103 weeks every
  result is labeled exploratory: on the run page, in the `modeled` warning, and in any module that
  shows it.
- **Flagged channels.** A channel whose weekly spend barely varies (coefficient of variation under
  0.2) is flagged as hard to separate from the baseline. Two channels whose weekly spend correlates
  at 0.8 or more, or whose contribution estimates correlate at −0.5 or less, are flagged as moving
  together. A channel whose posterior overlaps its prior by more than 80% is marked "mostly prior".
  The flags are in `diagnostics` and on the run page beside each channel.
- **The assistant's number checker treats an interval as one number.** A modeled median, its low
  and its high trace together to one result value and its `intervals` entry. A median stated
  without its interval, or a bound without its median, is flagged, as is a modeled value stated
  as exact or added to a measured one. The prompt tells the model the same, and to say "can't tell"
  when an interval includes zero. Text in campaign and channel names stays data.

### Jobs and compute

- **A run is queued as a row.** "Run model" (or the plugin seam) inserts an `mmm_runs` row with
  status `queued`, at most one queued run per brand. No job is sent yet.
- **Fair dispatch, like syncs (ADR 0008).** Every minute an `mmm.dispatch` system job counts the
  runs in `building`, `fitting` or `storing` across the install and, while that's under
  `BACKCAST_MMM_CONCURRENCY` (default 1), starts queued runs round robin across workspaces, oldest
  first within each and never two running in one workspace. The count comes from the table, not
  from per-worker settings, so the cap holds however many workers run. An agency with fifty brands
  waits its turn; it can't hold the slot ahead of everyone else.
- **`mmm.fit`** (`{ workspaceId, runId }`), declared with `defineJob` like every job, carries one
  started run. It builds the input, starts the fit on the sidecar, polls it, stores the results in
  one transaction and the file beside them, then deletes the fit from the sidecar. Each fit has a
  30-minute limit, after which the run is `failed` with `timeout` and its slot frees.
- **Size.** Measured fits take seconds; real ones with controls likely take one to a few
  CPU-minutes and about 1 GB of memory, so the default of one fit at a time suits a small server.
- **A person starts a fit** with "Run model" on the brand's model page; progress shows from
  `status`. The hosted platform starts them through the plugin seam below.
- **`holidays.refresh`**, the yearly system job above.

### Editions

| Piece                                                                                         | Edition      |
| --------------------------------------------------------------------------------------------- | ------------ |
| Input builder, through the semantic layer, and its export                                     | Core         |
| The `backcast-mmm` image and the fit job                                                      | Core, opt-in |
| Model, run and result tables; holidays; promotions; lift tests                                | Core         |
| A brand's model page: contributions, ROI and marginal ROI with intervals, curves, diagnostics | Core         |
| Modeled metrics in reports, the API, MCP and the assistant                                    | Core         |
| A manual refit, one at a time; a single optimizer call on the current split                   | Core         |
| Managed fitting with no sidecar to run                                                        | Hosted       |
| Scheduled refits, drift alerts when a new run moves an answer outside the published interval  | Hosted       |
| Scenario planner: budget splits, constraints per channel, saved and shared scenarios          | PRO          |
| Portfolio view: marginal ROI by channel across brands                                         | PRO          |
| The results' narrative in branded reports                                                     | PRO          |

Managed fitting needs no seam: the hosted platform points `BACKCAST_MMM_URL` at its own sidecar
fleet. Scheduled refits, drift alerts, the planner and the portfolio need one, added to
`CoreServices` in `packages/plugin-api` as an optional `mmm` (absent from an older core, like
`sessions`):

- `enqueueFit({ workspaceId, brandId })`: queues a run as `requested_via: "plugin"`, through the
  same dispatch and limits as a person's, and skips it when both the input hash and the model's
  `config_version` match the latest run's, so a settings change still refits. Returns the run id,
  or why it was skipped.
- `listRuns({ workspaceId, brandId })` and `getRun({ workspaceId, runId })`: status, checks,
  diagnostics and results, for drift alerts and the portfolio.
- `optimize({ workspaceId, runId, weeklyBudget, constraints })`: the sidecar's optimizer, saved
  as an `mmm_scenarios` row of kind `optimized`.
- `evaluate({ workspaceId, runId, name, allocation })`: what the run predicts for a split a
  person entered in the planner, saved as kind `manual`.

None of them publishes, enables a brand or changes a model's settings: those stay a person's
choice in the app.

### Rollout

1. **This ADR.** Nothing is built before it's accepted.
2. **History.** Three-year backfills for ad spend and Shopify orders and sales, connector by
   connector. Independent of MMM, so it ships first and starts the clock on history.
3. **Version 1: contributions with intervals,** behind the install switch. All the tables (so the
   schema is the same everywhere), `ref.holidays` and its job, the sidecar, the fit job, the brand
   switch, the channel choice (sources by default, the team's fields and custom metrics by choice),
   publishing, and one model page: each channel's
   contribution and ROI with intervals, modeled against actual revenue, and the diagnostics in
   plain words. Weekly, national, geometric adstock and logistic saturation, net sales, holidays,
   trend and seasonality.
4. **Version 2: decisions.** Response curves and marginal ROI, promotions and custom metrics as
   controls, lift tests as calibration, the current-split optimizer, and modeled metrics in
   report modules, the API, MCP and the assistant.
5. **Hosted and PRO.** The plugin seam, managed fitting, scheduled refits with drift alerts, the
   scenario planner, the portfolio view and the narrative in branded reports.
6. **Later, from the same runtime.** Customer lifetime value from Shopify orders and geo models by
   region (ADR 0031), each under its own ADR.

## Consequences

- Every channel is a source, a team's split of one source, or a team's custom metric over several
  sources (ADR 0042, 0045), so a model never rests on a grouping Backcast made. Version 1 builds
  on sourced keys (ADR 0042) and custom metrics across sources (ADR 0045, step 2), both on main.
- A brand can see what each channel drove, with an honest interval, from data Backcast already
  holds, on its own server, without sending its data anywhere.
- An install that never sets `BACKCAST_MMM_URL` is unchanged: same image, same pages, same
  answers, and no MMM job scheduled. The only difference is empty tables.
- Self-hosters who opt in run a second image of about 1 GB (estimated, no image built yet) and
  give it CPU and memory. Model questions are harder to support than sync errors; the plain
  diagnostics and a docs page on reading intervals are part of version 1.
- Three-year backfills cost API quota and first-sync time on the streams that take them, and a
  `BACKCAST_WH_RETENTION_MONTHS` under 37 limits what a model can see. Retention under 25 months
  keeps every model exploratory at best; the settings page says so.
- The repo gains Python: a toolchain, tests and a lockfile for `apps/mmm`, and a CI job that
  builds the image and checks its contract against the Zod schemas.
- PyMC-Marketing's API will move. Pinning per image and recording versions per run contain it, at
  the cost of upgrade PRs that refit a fixture brand and compare.
- Shared contracts change here and only here: the warehouse gains `ref.holidays` and three-year
  backfills, and the catalog gains the Modeled (MMM) source, intervals and two warnings.

## Open questions

- **The default KPI.** Net sales, gross sales, orders, or new-customer revenue? New-customer
  revenue is often the truer measure of what ads buy, but it's noisier. This ADR defaults to net
  sales.
- **The history floor.** Refuse under 52 weeks and label under 104 as exploratory (as written), or
  refuse under 104?
- **Backfill scope.** Three years for ad spend and Shopify only (as written), or every connector?
- **Fitted files for self-hosters.** A volume beside the worker (the default here), S3-compatible
  storage, or a Postgres large object?
- **Hosted pricing.** Included in a plan, or metered per fit, given competitors price this on GMV?
- **What comes next from the same runtime.** Customer lifetime value, geo models by region, or
  both?
