# @backcast/ai

## 0.24.0

### Patch Changes

- @backcast/connectors-sdk@0.24.0
  - @backcast/core@0.24.0

## 0.23.0

### Minor Changes

- e375ad7: Plugins can ask for a written summary of a published report (`core.ai.summarize`), with the workspace's own model and limits. It's always a draft: every number is checked against a fresh run of the report, and those that don't trace come back named for whoever approves it. Run `backcast migrate` (0124). The worker calls the model too, so set `BACKCAST_AI_EGRESS_ALLOW` there as on the web app (Compose and the quick start already do); it won't start on an entry it can't read.

### Patch Changes

- 25c5278: Requests to platforms and AI providers go through undici 8, keeping to HTTP/1.1 as before. Running Backcast from source needs Node 22.19 or later; the Docker image already has it.
- Updated dependencies [eeb4712]
- Updated dependencies [e2dad9c]
- Updated dependencies [8bb504e]
- Updated dependencies [25c5278]
- Updated dependencies [cad34a6]
  - @backcast/core@0.23.0
  - @backcast/connectors-sdk@0.23.0

## 0.22.0

### Minor Changes

- cd005b4: AI base URLs reach public addresses only, unless the operator lists addresses on the server's own
  network in `BACKCAST_AI_EGRESS_ALLOW`: comma-separated `host:port` entries, and IP addresses or CIDR
  ranges with an optional port, such as `host.docker.internal:11434`. `BACKCAST_AI_PRIVATE_URLS` is
  removed. A base URL the server may not reach gets one message on the settings form, saying the
  operator must add it there. The quick start image allows Ollama's and LM Studio's default local
  ports; Compose allows nothing by default. The connector SDK exports `parseAddressRange`, the parser
  `BACKCAST_EGRESS_ALLOW` uses.

  Upgrade: if a workspace uses a model on your own network (Ollama, LM Studio, a server on your LAN),
  set `BACKCAST_AI_EGRESS_ALLOW` on the web app to its host and port, such as
  `host.docker.internal:11434` or `ollama:11434`, before you start the new version, or its assistant
  stops answering. Remove `BACKCAST_AI_PRIVATE_URLS` from your `.env`; it's ignored.

  Security: AI base URLs no longer reach private and loopback addresses by default.

### Patch Changes

- Updated dependencies [cd005b4]
- Updated dependencies [3987cfc]
- Updated dependencies [bae0c6b]
  - @backcast/connectors-sdk@0.22.0
  - @backcast/core@0.22.0

## 0.21.0

### Patch Changes

- Updated dependencies [e4dd7c0]
  - @backcast/core@0.21.0
  - @backcast/connectors-sdk@0.21.0

## 0.20.0

### Minor Changes

- 9c0909d: The assistant and MCP keys that can draft can draft fields (ADR 0037). `draft_field` drafts a new field of the brand with its key, label, rules and fallback; `draft_field_change` drafts a new label or fallback, rules replaced by their place, or rules added for one of the brand's fields, never removing anything, and a workspace field only as the brand's own copy. Both are for owners and admins, never in a read-only workspace, checked by running the field editor's own save in a savepoint that's rolled back, and their new names and values are checked for numbers like the summary. The chat's card reads **AI draft · field** or **AI draft · field change** and opens on the Fields page, as does MCP's answer. `PROMPT_VERSION` is `2026-12-20`.

  Upgrade: none.

### Patch Changes

- Updated dependencies [00f5887]
- Updated dependencies [de98539]
- Updated dependencies [9c0909d]
- Updated dependencies [bcb7bac]
- Updated dependencies [c2efebf]
- Updated dependencies [168a968]
- Updated dependencies [0e8b646]
  - @backcast/core@0.20.0
  - @backcast/connectors-sdk@0.20.0

## 0.19.0

### Minor Changes

- c5d13dc: Organic post performance (ADR 0052). A new warehouse table, `wh.social_post_snapshot` (migration
  0107), holds each post's lifetime counters as read on a day, with its age then, so posts can be
  compared at the same age. Facebook Pages and Instagram read each post's counters every day for its
  first 30 days, then on days 60 and 90 (a new connection reads every post of the last two years once,
  at its real age); YouTube's come from its per-video days as running totals. A grant that can't read
  post insights skips them, and the account's totals keep syncing.

  New metrics measure posts at the same age: **Post views**, **Post reach**, **Post engagements**,
  **Post engagement rate**, **Posts measured** and views, reach and engagements **per post**, each at
  1, 7 and 30 days, by the day a post was published; and **Posts published**. They split by new post
  dimensions (`post.id`, `post.caption`, `post.format`, `post.published_date`, `post.weekday`,
  `post.hour`, the last three in the brand's time zone), which a custom field's rules can read.

  Post categories are fields over posts. A category set by hand on one post is kept in a lookup of
  the field's on `post.id`, which the field reads before its rules, so it always wins and is in the
  lookup's change log. The assistant can suggest categories from posts' captions as a lookup draft
  that does nothing until someone accepts it, and describes patterns between posts without saying a
  post caused a change in the account's numbers.

  A new **Social posts** page for each brand shows one organic account at a time: an account metric by
  day with a dot on each day a post went out (and, on its own axis, Google Analytics sessions from
  organic social or Shopify orders), the top posts at 1, 7 or 30 days, and each category of a field
  over posts against the period before. A category can be set on a post by hand there. When a grant
  can't read post insights, the page says which permission to grant.

  Upgrade: none.

- 144cb22: Timeline flags (ADR 0053), part one: a brand's notes. A new table, `brand_notes` (migration 0108),
  holds text pinned to a day or a run of days, for the whole brand or one connection or campaign,
  with a change log of every edit and delete. Notes are internal unless marked shared.

  The query API answers timeline flags beside a time series: send `flags: true` (or the kinds you
  want) and the answer carries `flags`, by day: the brand's notes, posts published and efforts'
  starts and ends, from the sources the metrics read and never another source's. A key that sees
  shared targets only gets shared notes only. MCP's `query_metrics` and the assistant read them; the
  assistant may cite a note as context, and never says a flag caused a change.

  Creative launches come from each ad's days with impressions: an ad's first day is a "creative
  launched" flag, several in one ad set on one day one "creative refresh" flag listing them, and its
  last day, once 7 days with none follow, a "creative stopped" flag. A new metric, **Ads launched**,
  counts ads by their first day with impressions, by platform, campaign, ad set or ad.

  Campaign changes land in a new warehouse table, `wh.ad_change_events` (migration 0109), and become
  flags on charts of their platform: Google Ads reads the account's change history (the last 30
  days) and Meta Ads the ad account's activity log, each change with what changed and its old and
  new values where the platform gives them, never who made it. TikTok Ads, which has no change
  history the connector can read, stores each campaign's and ad group's status, daily budget and bid
  type every day in `wh.ad_settings_snapshot`, and a change from one day to the next is flagged "on
  or before" the day it was seen. Meta does the same while its login can't read the activity log,
  and the query API says so with a `change_log_unavailable` warning.

  Every chart over time now shows a row of flags under its axis: a dot on each day with flags, one
  marker with a count for several, which lists them when tapped. **Flags shown** picks the kinds, and
  notes and campaign changes show by default everywhere, creative launches and posts on charts of ad
  metrics and on Social posts. A new **Notes** page lists a brand's notes, and a note can be added
  from any chart. The assistant and MCP clients can draft a note, which is saved only when someone
  adds it. "Include internal targets" on a report is now "Include internal targets and notes".

  Two new field templates sort the paid side by ad set and ad: **Creative type** (UGC, video, static)
  and **Ad set funnel stage** (prospecting, retargeting), from their names and the ad's format. The
  assistant can suggest ad sets' categories as a lookup draft on the ad set, saved only when someone
  accepts it.

  Upgrade: none.

### Patch Changes

- Updated dependencies [071f0ff]
- Updated dependencies [85a4e65]
- Updated dependencies [44c3fd2]
- Updated dependencies [c5d13dc]
- Updated dependencies [dd29922]
- Updated dependencies [144cb22]
  - @backcast/core@0.19.0
  - @backcast/connectors-sdk@0.19.0

## 0.18.0

### Minor Changes

- 0bf0c5e: The assistant can draft custom metrics for owners and admins (ADR 0037), from a metric template or its own steps. A draft changes nothing: it shows as a card under the answer, and the person opens it on the Fields page, changes anything in the builder, and accepts or discards it. It's checked as the builder checks a save, and the numbers in its name and summary are checked like an answer's. New read tool `list_metric_templates`.

### Patch Changes

- 78d80a9: The assistant and MCP keys that can draft can draft lookups (ADR 0037). `draft_lookup` proposes names for a lookup's values with no name yet, or a new lookup with its entries, for an owner or admin to open on the Fields page and accept or discard. It's checked by the lookup card's own save in a savepoint that's rolled back, it only adds names, and the names it chose are checked for numbers. The chat's card reads **AI draft · lookup** and opens the lookup's card; MCP answers with the same address. The prompt's version is `2026-12-16.2`.

  Upgrade: none. MCP keys made with **Can draft** get the tool at once.

- afe3d8d: The assistant and MCP keys that can draft can draft targets (ADR 0037). `draft_target` proposes a target on one of the brand's engagements, for an owner or admin to open on the engagement's page and accept or discard. It's checked by Add target's own save in a savepoint that's rolled back, it's internal unless it asks for shared (and a shared one still waits for the person to confirm), and its summary is checked for numbers. The chat's card reads **AI draft · target** and opens the engagement's targets; MCP answers with the same address. The prompt's version is `2026-12-16.3`.

  Upgrade: none. MCP keys made with **Can draft** get the tool at once.

- Updated dependencies [60c7108]
- Updated dependencies [3e0ffbc]
- Updated dependencies [4879815]
- Updated dependencies [0bf0c5e]
- Updated dependencies [38abddd]
- Updated dependencies [d09f22e]
- Updated dependencies [f324170]
- Updated dependencies [245dba7]
- Updated dependencies [751282a]
- Updated dependencies [62347bf]
- Updated dependencies [78d80a9]
- Updated dependencies [d5410a8]
- Updated dependencies [86636bc]
- Updated dependencies [a81f95d]
- Updated dependencies [036e1da]
- Updated dependencies [76e92f4]
- Updated dependencies [afe3d8d]
  - @backcast/core@0.18.0
  - @backcast/connectors-sdk@0.18.0

## 0.17.0

### Minor Changes

- a498410: Blends become custom metrics (ADR 0045). Migration 0093 copies each blend into a custom metric of the same key and name, across its sources (`metric.<key>`): a sum adds its parts, a ratio divides its sums times its multiplier, a calculated blend keeps its steps. Saved reports, report versions and templates, targets and custom metrics that read `blend.<key>` are rewritten to `metric.<key>`, and the blend tables go. The Blends section of the Fields page, the blend mark, a blend's parts under its number and beside it in CSV files, `blend.` keys, `meta.blends`, the rows' `parts`, MCP's `blends` and a target's `blend`, and the assistant's "blend not named" check are gone. A target on efforts across platforms still shows each platform's part, with no blend mark. Removed exports: the blend schemas of `@backcast/core` (`Blend`, `BlendDefinition`, `isBlendKey`, `QueryBlend`, `ToolBlend` and the rest), the blend helpers of `@backcast/db`, and `checkBlend`, `checkBlendDefinition` and `queryBlendedMetrics` of `@backcast/semantic`.

  Upgrade: blends are custom metrics now, asked for as `metric.<key>` instead of `blend.<key>`. Saved reports, targets and templates are rewritten for you; change saved API calls, MCP prompts and dashboards outside Backcast that ask for `blend.` keys or read `meta.blends` or `parts`. A blend's change log becomes one entry, as it stands. Back up before you upgrade: the down migration brings the blend tables back empty.

- 6955e12: Metrics by source for everyone (ADR 0042, step 9). Backcast never adds two sources together on its own: every metric reads one source, named in its key (`spend@meta-ads`, `revenue@shopify`), and the only numbers across sources are custom metrics your team builds or picks from a template on the Fields page (ADR 0045). `BACKCAST_SOURCED_METRICS` is gone.

  **For API key holders:** `/v1` isn't published yet (releases are 0.x), so this changes without a new version. A query with a metric key that names no source, such as `spend`, is now refused: `400 source_required`, with `sources` listing the keys the brand has for each one, such as `{ "spend": ["spend@google-ads", "spend@meta-ads"] }`. Ask for each metric on its source, or for a custom metric (`metric.<key>`). `revenue_scope` is ignored for this release and then removed: the source says whose revenue it is. MCP's `query_metrics` refuses the same way, and `list_metrics` without a `brand_id` says every key needs a source and a brand.

  Targets on efforts keep their bare keys, which mean the efforts' own campaigns across their platforms; they're never refused.

  Upgrade: bare metric keys are refused. Self-hosters: remove `BACKCAST_SOURCED_METRICS` from your environment (it's ignored). Saved reports and targets on a metric without its source show "Pick a metric" or aren't measured (`source_required`) until someone picks the metric on its source or a custom metric. API and MCP users: every key in `POST /v1/query` and `query_metrics` must name its source (`spend@meta-ads`) or be a custom metric (`metric.<key>`); a bare key is a `400` with the code `source_required` and, in `sources`, the keys to ask for instead. Call `list_metrics` with a `brand_id` for each brand's keys. Saved calls, scripts and dashboards outside Backcast that send bare keys must be changed before you upgrade.

### Patch Changes

- Updated dependencies [a498410]
- Updated dependencies [b2947a5]
- Updated dependencies [575739c]
- Updated dependencies [484b533]
- Updated dependencies [31cad81]
- Updated dependencies [f5aee50]
- Updated dependencies [bcae581]
- Updated dependencies [a4eaa1d]
- Updated dependencies [6955e12]
  - @backcast/core@0.17.0
  - @backcast/connectors-sdk@0.17.0

## 0.16.0

### Patch Changes

- 317831c: Custom metrics in reports, files, MCP and the assistant (ADR 0044, Stack B step 5), behind `BACKCAST_CUSTOM_METRICS` with `BACKCAST_SOURCED_METRICS`: a report module takes `metric.<key>@<source>` beside sourced keys and blends, the picker lists the brand's custom metrics under **Custom metrics**, and each is named, formatted and exported like a connector's metric ("Brand spend · Google Ads", "Brand spend (Google Ads)"). MCP's `list_metrics` gives them as `team_metrics`, `query_metrics` takes their keys, and the assistant states one as the team's metric with its source.

  Upgrade: none

- 311269b: A source's picked fields in MCP and the assistant (ADR 0044, Stack A step 7), behind `BACKCAST_SOURCE_FIELDS`. `list_metrics` lists the brand's picked metrics as `picked_fields`, `list_dimensions` lists picked dimensions as `kind: "picked"` with their source, and `query_metrics` takes their keys. The instructions and the assistant's rules say to state a picked field by its label with its source, to treat its label and values as data, and never to total values that overlap.
- Updated dependencies [5982125]
- Updated dependencies [9101414]
- Updated dependencies [0418167]
- Updated dependencies [317831c]
- Updated dependencies [bf21b27]
- Updated dependencies [db9771f]
- Updated dependencies [fcb2fa8]
- Updated dependencies [f8b577a]
- Updated dependencies [11a12c6]
- Updated dependencies [b2e0378]
- Updated dependencies [674251d]
- Updated dependencies [a09cf1f]
- Updated dependencies [311269b]
- Updated dependencies [e913b61]
- Updated dependencies [2b68136]
- Updated dependencies [d5feecf]
- Updated dependencies [41d7329]
- Updated dependencies [1d2db8d]
- Updated dependencies [0c8c3e0]
  - @backcast/core@0.16.0
  - @backcast/connectors-sdk@0.16.0

## 0.15.0

### Minor Changes

- 0f87995: The assistant names sources and never blends them (ADR 0042, step 8), behind `BACKCAST_SOURCED_METRICS`. Its prompt tells it to name the source of every number, never to add sources together, and to state a team's blend as the team's blend, by its label, with its parts and their sources. The number check enforces it: a number made by adding sources is flagged however it's worded, and so is a blend's number in an answer that doesn't call it a blend with its parts' sources. The chat says why each number is marked.

### Patch Changes

- 572b319: A connector's `ctx.http` reaches public addresses only (ADR 0040). The connector SDK's new
  `@backcast/connectors-sdk/egress` export, `guardedHttp`, sends with undici's own fetch through a
  pool that checks the address each connection actually goes to, on every redirect and for an address
  written in the URL, and refuses private, loopback, link-local and cloud metadata addresses. The
  worker and the web app's connect flow hand it to every connector, and the CSV connector now sends
  through `ctx.http` instead of a guard of its own. `BACKCAST_EGRESS_ALLOW` lists addresses and CIDR
  ranges on a self-hoster's own network that connectors may reach as well.

  Upgrade: if you set `BACKCAST_CSV_ALLOW_PRIVATE=on` to read CSV files from your own network, list
  those servers' addresses in `BACKCAST_EGRESS_ALLOW` instead, on the web app and the worker, such as
  `BACKCAST_EGRESS_ALLOW=192.168.1.20`. `BACKCAST_CSV_ALLOW_PRIVATE=on` still works in this release,
  with a warning at startup, and goes in the next minor release. A `BACKCAST_EGRESS_ALLOW` entry that
  isn't an address or range stops the web app and the worker at startup, as does
  `BACKCAST_E2E_FAKE_GOOGLE=on` with `NODE_ENV=production`: that flag is for browser checks only.

  Security: CSV links can no longer reach a cloud metadata address that sits in public address space.

- Updated dependencies [430dba1]
- Updated dependencies [138c7df]
- Updated dependencies [572b319]
- Updated dependencies [d3c94f6]
- Updated dependencies [4b7d7ba]
- Updated dependencies [1b9ca86]
- Updated dependencies [41ecdb0]
- Updated dependencies [7e4f378]
- Updated dependencies [b07f5cb]
- Updated dependencies [2a2f340]
  - @backcast/core@0.15.0
  - @backcast/connectors-sdk@0.15.0

## 0.14.0

### Patch Changes

- Updated dependencies [406d3f1]
- Updated dependencies [7c30bcb]
  - @backcast/core@0.14.0
  - @backcast/connector-csv@0.14.0

## 0.13.0

### Minor Changes

- 6d8300f: The assistant opens from a button at the bottom right of every brand page instead of having a page of its own. The chat opens over the page, as a floating panel on wider screens and full screen on a phone, and keeps the conversation as you move between the brand's pages. Each question carries the page it's asked from, so when a question names no period, the assistant uses the Overview's range, the efforts' date filter or the open saved report. The brand menu no longer has **Assistant**; its old address opens the assistant on the brand's Overview.

### Patch Changes

- Updated dependencies [1993eb6]
- Updated dependencies [1993eb6]
- Updated dependencies [19a46a5]
- Updated dependencies [f27bdb0]
- Updated dependencies [c272583]
- Updated dependencies [bf88b41]
- Updated dependencies [d57c9a2]
- Updated dependencies [a0f085a]
- Updated dependencies [8e5fac0]
- Updated dependencies [ddad6d3]
- Updated dependencies [a57657c]
- Updated dependencies [c277224]
- Updated dependencies [65aaf1a]
- Updated dependencies [1993eb6]
  - @backcast/core@0.13.0
  - @backcast/connector-csv@0.13.0

## 0.12.0

### Patch Changes

- @backcast/connector-csv@0.12.0
  - @backcast/core@0.12.0

## 0.11.0

### Minor Changes

- aa44345: The AI assistant's server side (ADR 0024): a turn runs the eight MCP read tools in process, as the person on one brand, plus an exact `compute` tool; every number in the answer is checked against the turn's queries, run again, and flagged when it doesn't trace; conversations are saved privately per person, with a usage row per answer, a rate of 30 questions in 10 minutes and the workspace's monthly token limit. The MCP read tools now take a reader rather than an API key (no change to what they answer), and the data marking moves to `@backcast/core`. Real-model evals run in a manual or nightly "AI evals" workflow when a key is set, never in PR CI.
- 4449bb9: The AI assistant's chat, on every brand's new Assistant tab (ADR 0024). Ask about the brand's numbers. While it works, the chat lists each tool it reads, then shows the answer once its numbers are checked. Each answer is labelled as an AI draft with the model's name, marks any number that couldn't be checked against the data, and shows which tools ran with what input. Your conversations about the brand are private to you, and you can delete them. The assistant is no longer in preview: the `BACKCAST_AI` setting is gone, and the AI settings are always under Workspace > AI. A server that still sets `BACKCAST_AI` can leave it, since nothing reads it.
- 0e198e6: AI provider settings for the assistant (ADR 0024), under Workspace > AI. Owners and admins pick a provider (Anthropic, OpenAI, Google Gemini, or any OpenAI-compatible endpoint, with Ollama and LM Studio presets), a model, an optional base URL and monthly token limit, and the workspace's own API key, then test the connection. The key is sealed with the workspace's key, bound to its provider and base URL, never shown again or logged; changing the provider or base URL needs the key again. Base URLs may reach your own network unless `BACKCAST_AI_PRIVATE_URLS=off`, and never a cloud metadata address. Migration 0040 adds the settings, conversation and usage tables. See "Set up the AI assistant" in the docs.

### Patch Changes

- Updated dependencies [aa44345]
- Updated dependencies [0e198e6]
- Updated dependencies [0605047]
- Updated dependencies [349b9f0]
  - @backcast/core@0.11.0
  - @backcast/connector-csv@0.11.0
