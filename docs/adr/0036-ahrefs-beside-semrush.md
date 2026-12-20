# 0036. Ahrefs beside Semrush on the SEO tables

- Status: Accepted (2026-12-18)
- Amends: [0022](0022-organic-local-merchant-crm-seo-facts.md) (a second SEO provider on the
  Semrush tables, a `provider` column, `database` renamed `market`, a location in the rank keys,
  new columns and metrics, and step 6 of the build order), [0009](0009-semantic-layer-and-query-api.md)
  (a binding that never adds two providers together). Adds to the metric catalog
  ([0004](0004-core-data-model.md)).
- Date: 2026-12-13

## Context

ADR 0022 named its SEO tables for the subject, not the provider, so that "Ahrefs or DataForSEO
rank data lands in them later" under its own ADR. Agencies use Semrush or Ahrefs, rarely both, and
a brand reported on Ahrefs today has no SEO figures in Backcast. Semrush isn't built yet (it's step
6 of 0022's build order), so its tables can still take the changes a second provider needs without
a migration on landed data.

### What the Ahrefs API v3 gives

Every page below was opened on 2026-12-13.

- **Access.** "Lite and higher" plans include API v3, with 200,000 units a month on Lite ($129),
  800,000 on Standard, 2M on Advanced and a custom amount on Enterprise. Lite returns at most 100
  rows a request, Standard 250 and Advanced 500 ([SEO API](https://ahrefs.com/seo-api),
  [About API v3](https://help.ahrefs.com/en/articles/6559232-about-api-v3)). Workspace owners and
  admins create keys in Account settings. Each key has an expiry the creator sets (up to 10 years),
  stops working when its creator leaves the workspace, and can carry its own monthly unit cap
  ([API keys](https://docs.ahrefs.com/api/docs/api-keys-creation-and-management.md)). A key is
  sent as a Bearer token. The default limit is 60 requests a minute
  ([Introduction](https://docs.ahrefs.com/api/docs/introduction.md)).
- **Units.** A request costs `max(50, per_row_cost × rows)`, where the per-row cost is the sum of
  the fields it selects, filters or sorts on (most fields 1 unit, some 5 or 10). Cached responses
  are free. Each response reports its cost in `x-api-units-cost-total-actual`. Rank Tracker,
  Management and a few other endpoints are free
  ([Limits consumption](https://docs.ahrefs.com/api/docs/limits-consumption.md)).
  `subscription-info/limits-and-usage` is free and returns the plan, the workspace's and the key's
  limit and usage this billing month, the reset date and the key's expiry
  ([Limits and usage](https://docs.ahrefs.com/en/api/reference/subscription-info/get-limits-and-usage)).
  Plans that allow it charge pay-as-you-go units past the allowance.
- **Domain figures, any past date.**
  [`site-explorer/metrics`](https://docs.ahrefs.com/en/api/reference/site-explorer/get-metrics)
  takes a `date` and an optional `country` (worldwide when left out) and returns `org_keywords`
  (top 100), `org_keywords_1_3`, `org_traffic` (estimated monthly organic visits), `org_cost`
  (its value, USD cents), and the paid equivalents. One row, under the 50-unit minimum.
  [`metrics-history`](https://docs.ahrefs.com/en/api/reference/site-explorer/get-metrics-history)
  returns the same traffic and cost by day, week or month.
- **Backlink profile, any past date.**
  [`domain-rating`](https://docs.ahrefs.com/en/api/reference/site-explorer/get-domain-rating)
  returns Domain Rating (0 to 100, logarithmic) and Ahrefs Rank for a `date`.
  [`backlinks-stats`](https://docs.ahrefs.com/en/api/reference/site-explorer/get-backlinks-stats)
  returns live and all-time backlinks and referring domains for a `date`. Neither takes a country.
  [`domain-rating-history`](https://docs.ahrefs.com/en/api/reference/site-explorer/get-domain-rating-history),
  [`refdomains-history`](https://docs.ahrefs.com/en/api/reference/site-explorer/get-refdomains-history)
  and [`url-rating-history`](https://docs.ahrefs.com/en/api/reference/site-explorer/get-url-rating-history)
  return the same series by day, week or month (monthly by default).
- **Keyword position buckets, any past date.**
  [`keywords-history`](https://docs.ahrefs.com/en/api/reference/site-explorer/get-keywords-history)
  returns counts of organic keywords in positions 1–3, 4–10, 11–20, 21–50 and 51+ by day, week or
  month, with an optional country.
- **Every keyword a domain ranks for.**
  [`organic-keywords`](https://docs.ahrefs.com/en/api/reference/site-explorer/get-organic-keywords)
  lists keywords with best position, URL, volume and traffic for a `date`. Volume and traffic cost
  10 units a row each, so a domain with 20,000 keywords costs over 400,000 units a read.
- **Rank Tracker, free.**
  [`rank-tracker/overview`](https://docs.ahrefs.com/en/api/reference/rank-tracker/get-overview)
  takes a project, a `date` and a device and returns each tracked keyword's `position`, `url`,
  `volume`, `traffic`, `tags`, `country`, `location`, `serp_updated`, and `keyword_is_frozen`
  (over the plan's tracked keyword limit). Projects and their keywords are listed through the
  [Management API](https://docs.ahrefs.com/en/api/reference/management). Rank Tracker refreshes
  weekly on every plan by default
  ([help](https://help.ahrefs.com/en/articles/604245-how-frequently-do-my-tracked-keywords-get-updated)).
- **Ahrefs Connect** is an OAuth program for third-party apps that spends the connecting user's
  units. Apps start inactive and need Ahrefs' approval
  ([API guide](https://docs.ahrefs.com/ahrefs-connect/docs/api-guide.md)).

**Not verified** from the docs: how far back the dated endpoints reach; which day a `monthly`
history point stands for; whether Rank Tracker `overview` returns rows for a date it didn't check
(carrying the last check forward) or only on `serp_updated` days; how a past Rank Tracker `date`
is retained; whether the per-plan row cap applies to free endpoints and how to page past it;
whether `position` is null for a keyword outside the top 100; the time zone of Ahrefs' dates; and
the per-row costs of `keywords-history` fields. Each is checked in the connector PR against a
recorded response.

## Decision

Ahrefs is a second provider on 0022's SEO tables. A figure whose definition matches Semrush's goes
in the same column, with a `provider` column beside it. A figure that's defined differently gets
its own column and its own metric, and is never summed with or compared as Semrush's.

### Table changes to 0022

Semrush isn't built, so these change 0022's tables as specified, not landed ones:

- `wh.seo_domain_monthly`, `wh.seo_backlinks_monthly` and `wh.rank_keyword_daily` add
  `provider text not null` (`semrush` or `ahrefs`, checked), written by the loader from the
  connection.
- `database` becomes `market` on `wh.seo_domain_monthly`: Semrush's regional database code, or the
  two-letter country Ahrefs was asked for, or `all` for Ahrefs worldwide (no `country`).
- `wh.seo_backlinks_monthly` drops `database` from its key. Neither provider splits a backlink
  profile by country.
- `wh.rank_keywords` and `wh.rank_keyword_daily` add `location text not null default ''` to their
  keys. A Semrush campaign is one location and device, so `''`. An Ahrefs project can track one
  keyword in several locations; its `location` is `<country>:<location>` from the response.
  `tracking_id` for Ahrefs is `<project_id>:<device>`.

### Mapping

| Ahrefs figure                                | Column                                                             | Same as Semrush?                                   |
| -------------------------------------------- | ------------------------------------------------------------------ | -------------------------------------------------- |
| `metrics.org_keywords`                       | `seo_domain_monthly.organic_keywords`                              | yes (top 100)                                      |
| `metrics.org_traffic`                        | `organic_traffic`                                                  | yes                                                |
| `metrics.org_cost` ÷ 100                     | `organic_traffic_cost`, `currency` `USD`                           | yes                                                |
| `paid_keywords`, `paid_traffic`, `paid_cost` | `paid_keywords`, `paid_traffic`, `paid_traffic_cost`               | yes                                                |
| `keywords-history` top3 … top51_plus         | new `organic_keywords_1_3`, `_4_10`, `_11_20`, `_21_50`, `_51_100` | new, null for Semrush until its PR checks a source |
| `backlinks-stats.live`                       | `seo_backlinks_monthly.backlinks`                                  | yes (live links)                                   |
| `backlinks-stats.live_refdomains`            | `referring_domains`                                                | yes                                                |
| `domain-rating.domain_rating`                | new `domain_rating numeric(5, 2)`                                  | no                                                 |
| (Semrush Authority Score)                    | `authority_score`, null for Ahrefs                                 | no                                                 |
| Rank Tracker `position`, `url`, `traffic`    | `rank_keyword_daily.position`, `landing_url`, `estimated_traffic`  | yes                                                |
| Rank Tracker `volume`, `tags`                | `rank_keywords.search_volume`, `tags`                              | yes                                                |
| (Semrush visibility)                         | `rank_keyword_daily.visibility`, null for Ahrefs                   | no Ahrefs field                                    |

Same definition isn't same number: each provider estimates from its own crawl and click model, and
Ahrefs' traffic is often well apart from Semrush's for one domain. Domain Rating and Authority Score
are different scales built differently, so they're two metrics. Ahrefs Rank and URL Rating aren't
stored: one is a global ordinal, like Semrush Rank, and the other is a page's, and 0022 stores no
page-level backlink data. The all-time counts aren't stored; live counts match Semrush's.

`organic-keywords` isn't synced: its cost grows with the domain's keyword count, and Rank Tracker
and Search Console already cover the keywords a brand cares about. Semrush's equivalent isn't
synced either.

### Never two providers in one figure

A brand with both a Semrush and an Ahrefs connection has two estimates of the same domain. Adding
them would double it. So:

- Each brand has an SEO provider, a brand setting set to the first SEO connection's provider and
  changeable in brand settings. Metrics bound to the shared columns read that provider's rows
  unless the query filters on `provider`.
- `provider` is a dimension on every SEO metric. Broken down by it, each provider's row shows its
  own figure, and a total row across providers is null with a warning, as a month metric across
  two months is (ADR 0002). This is a new binding option, `Binding.exclusiveBy`, in
  `packages/semantic`.
- `domain_rating` and `authority_score` read only their own provider, so neither needs the rule.

### Grain and restatement

Domain and backlink figures are stored at **month** grain in the existing monthly tables, as a
level: the figure as of the month's last day, read from the dated endpoints (`metrics`,
`domain-rating`, `backlinks-stats`, and `keywords-history` with `date_from` = `date_to` = that
day). Ahrefs could give days, but these are estimates of a monthly rate or a stock, not daily
activity, and storing them by month keeps one grain with Semrush on one table. The dated read
makes "as of the last day" exact instead of relying on what a `monthly` history point means.

The stream runs once a month, on the 2nd (UTC), and writes the month just closed and restates the
month before it, delete-and-insert per connection, month, domain and market. Backfill is 12 months.
Only complete months are written. The metrics follow 0022 and ADR 0002: a result row covering
exactly one stored month gets the value; any other gets null and a warning.

Rank Tracker lands in `wh.rank_keyword_daily` as Semrush does: read weekly with a 35-day window,
one row per keyword on each day Ahrefs checked it (`serp_updated`), never a carried-forward day.
Frozen keywords aren't stored. `source_tz` is `utc` until the connector PR shows otherwise.
`keywords_tracked`, `keywords_ranked`, `keywords_top_3` and `keywords_top_10` are `last` per
subject (connection, tracking id and location), then summed across subjects, as 0022 has it.

### Catalog changes

- `domain_rating`: month, level, up. Ahrefs only.
- `organic_traffic_value`: month, sum of `organic_traffic_cost` for the one month, USD, up. Both
  providers; 0022 stored the column without a metric.
- `organic_keywords_top_3` (`organic_keywords_1_3`) and `organic_keywords_top_10` (`_1_3 + _4_10`
  per row): month, level, up. Distinct from Rank Tracker's `keywords_top_3` and `keywords_top_10`,
  which count tracked keywords, not every keyword the domain ranks for.
- `rank_visibility` divides by a new input, `visibility_keyword_days` (rows where `visibility`
  isn't null), instead of `tracked_keyword_days`, so Ahrefs rows don't dilute it.
- `provider` dimension and `Binding.exclusiveBy` (above).

### Access and cost

Bring your own key in every edition, as Semrush: Backcast doesn't resell rank data, and Cloud has
no managed Ahrefs key. The connection stores one Ahrefs API key with envelope encryption (ADR
0006). It needs Lite or higher. The setup page tells the user to create a key for Backcast alone
and to set that key's monthly unit cap in Ahrefs.

Units stay bounded three ways:

1. **Known cost per run.** Every domain read is one row, so each request costs the 50-unit
   minimum: four requests per domain and market per month, 200 units. The monthly run reads two
   months, 400 units per domain and market. A brand with its domain and five saved competitors
   (0022 settled answer 6) in one market uses 2,400 units a month, about 1% of Lite's allowance.
   Backfill costs 2,400 units per domain and market, once. Rank Tracker is free.
2. **A budget on the connection.** A monthly unit budget, default 10,000. Before each run the
   connector estimates the run from its request count, calls `limits-and-usage`, and doesn't start
   if the estimate would pass the connection's budget, the key's cap, or the workspace's included
   units. It never spends pay-as-you-go units. A run that doesn't start reports "Ahrefs unit budget
   reached" as a sync warning and writes nothing. The connector records each response's
   `x-api-units-cost-total-actual` per run, so Backcast's tally is Ahrefs' own figure.
3. **Rate.** Requests stay under 60 a minute and back off on 429.

The setup page shows, before the connection is saved: the plan, its units used and included this
month and the reset date (from `limits-and-usage`), the estimate ("about 2,400 units a month and
2,400 once for history, for 6 domains in 1 market; Rank Tracker reads are free"), and the budget.
The connection page shows units Backcast used this month against the budget, and warns 14 days
before the key expires.

### Build order

Step 6 of 0022's build order becomes **Semrush and Ahrefs**, built alongside: the first PR creates
the four tables with the changes above, then the Semrush and Ahrefs connectors follow as separate
PRs, each with its mapping in `packages/warehouse/src/mappings/` and contract tests against
recorded responses. Ahrefs needs nothing Semrush doesn't except `domain_rating` and
`Binding.exclusiveBy`, which ship with the Ahrefs connector.

## Consequences

- A brand on either tool gets SEO figures, and switching tools keeps one set of metrics and
  dashboards. A brand on both sees each provider's own figure and never a sum of the two.
- Domain Rating and Authority Score stay apart. A target set on one doesn't carry to the other.
- The 0022 tables change before they exist, so no data migration. Semrush's connector writes
  `provider`, `market` and `location` it would not otherwise need.
- `Binding.exclusiveBy` is a small query compiler change with its own tests; it's the same
  null-with-a-warning path month metrics already take.
- Self-hosters pay for an Ahrefs plan, and the budget check means a run may skip rather than spend.
- No PRO code is involved.

## Settled at acceptance

A maintainer accepted this ADR as proposed on December 18, 2026: each open question takes its
recommended answer.

1. **Brand SEO provider.** A brand setting, set to the first SEO connection's provider and
   changeable in brand settings, as the Decision has it.
2. **Daily domain figures.** Month grain only, as the Decision has it. No day-grain table.
3. **Rank Tracker competitors.** The ADR gives no recommendation, and the Decision doesn't store
   them. It stays open for the Ahrefs connector PR to settle with a maintainer.
4. **Ahrefs Connect for Cloud.** The ADR gives no recommendation; every edition brings its own key
   for now. It stays open for the Ahrefs connector PR to raise once the key-based connector ships.
5. **Default budget.** 10,000 units a month, per connection, as the Decision has it.
6. **Row cap.** The connector PR finds out whether Lite's 100-row cap applies to Rank Tracker and
   pages by tag or keyword if so; if it can't page, it fails loudly rather than load a partial
   project.

## Amended at build

1. **Built with Semrush, in migration 0110.** The four tables land with `provider`, `market`,
   `location`, the position bucket columns and `domain_rating` as this ADR specifies, plus a
   `role` column on the two monthly tables (ADR 0022, amended at build, item 17): competitors are
   domains saved on the brand, and both providers will read them. `organic_traffic_value` and
   `visibility_keyword_days` ship with Semrush. `organic_keywords_top_3` and `_top_10` join the
   catalog unbound, since Semrush doesn't fill the buckets; the Ahrefs connector binds them.
2. **Not built yet:** the brand's SEO provider setting and `Binding.exclusiveBy`, which only
   matter with a second provider, and `domain_rating`, as the build order has it. Until then a
   brand with two Semrush connections reading one domain gets null with `not_by_period` for a
   month that holds both rows (ADR 0022, amended at build, item 18), never their sum.
