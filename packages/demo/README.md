# @backcast/demo

A seeded, deterministic year of data for a fictional coffee roaster, used for the demo workspace,
fixtures and screenshots. Every name in it is invented.

`generateDemo()` returns rows in the shape each connector stream lands, from 2025-12-01 to
2026-11-30:

| Stream                                  | Grain                         |
| --------------------------------------- | ----------------------------- |
| `google-ads/campaign_performance_daily` | day, campaign                 |
| `google-ads/conversion_action_daily`    | day, campaign, action         |
| `meta-ads/campaign_insights_daily`      | day, campaign                 |
| `meta-ads/campaign_actions_daily`       | day, campaign, action type    |
| `google-ads/ad_group_daily`             | day, ad group                 |
| `google-ads/ad_daily`                   | day, ad                       |
| `google-ads/device_daily`               | day, campaign, device         |
| `google-ads/keyword_daily`              | day, keyword                  |
| `google-ads/search_term_daily`          | day, search term (capped)     |
| `google-ads/ad_group_action_daily`      | day, ad group, action         |
| `google-ads/search_share_daily`         | day, campaign or ad group     |
| `google-ads/reach_weekly`               | ISO week, campaign or account |
| `google-ads/reach_monthly`              | month, campaign or account    |
| `meta-ads/ad_set_insights_daily`        | day, ad set                   |
| `meta-ads/ad_insights_daily`            | day, ad                       |
| `meta-ads/device_insights_daily`        | day, campaign, device         |
| `meta-ads/ad_actions_daily`             | day, ad, action type          |
| `meta-ads/device_actions_daily`         | day, campaign, device, action |
| `meta-ads/reach_weekly`                 | ISO week, campaign or account |
| `meta-ads/reach_monthly`                | month, campaign or account    |
| `gsc/search_by_device_daily`            | day, device                   |
| `gsc/search_by_query_daily`             | day, query (capped)           |
| `ga4/sessions_by_channel_daily`         | day, channel, source, medium  |
| `ga4/key_events_daily`                  | day, channel, key event       |
| `klaviyo/campaign_performance_daily`    | send day, campaign, channel   |
| `klaviyo/flow_performance_daily`        | day, flow, channel            |
| `shopify/orders`                        | order, restated by order      |
| `shopify/sales`                         | sale line, restated by order  |
| `youtube/channel_daily`                 | day                           |
| `youtube/video_daily`                   | day, video, and `(other)`     |
| `youtube/channel_snapshot`              | day (subscriber count)        |
| `youtube/traffic_daily`                 | day, traffic source, type     |

The ad platform detail (ADR 0035) is split from each campaign's day, so ad groups, ads, devices,
keywords and search terms add up exactly to the campaign rows. Search impression share falls
under 10% on some days, which Google sends as a bound, and reach is per ISO week and month, per
campaign and for the account, never summed.

The YouTube channel (ADR 0022) posts about two videos a week, long-form and Shorts, and a monthly
live tasting. Each video's views climb and fade, and a back catalog fills each day's `(other)` row,
so the videos add up exactly to the channel's day. Each video's views and minutes are split across
traffic sources by its format (Shorts mostly from the Shorts feed, live streams from subscribers
and notifications), adding up exactly too. Its subscriber count is rounded down to three
significant figures, as YouTube sends it.

Every stream is typed from the warehouse's mapping schemas, so they land in `raw` and load into
`wh` like a real connector's rows.

The year has a weekly rhythm, a winter-leaning season, a holiday lift, a January dip, a handful of
promotions and Black Friday through Cyber Monday. Amounts are exact decimal strings in USD.

The output is identical on every run: each stream and day draws from its own generator, seeded by
name, so changing one stream doesn't shift the others. A test pins a hash of the whole dataset; when
you change the generator on purpose, update the hash in the same PR.

## Loading it

`loadDemo(db)` creates the demo workspace (slug `demo`) with one brand and a connection per
provider, then loads the year through the same path as a real sync. Each stream lands in `raw` by
month window (Shopify by batch of orders), then loads into `wh` through the stream's mapping. It is
idempotent: ids are fixed and every load is delete-and-insert, so running it again leaves the same
rows. Pass `{ from, to }` to load part of the year. A full year is about 380,000 rows and
loads in about half a minute.

Each stream is recorded in `sync_state` as a real sync would be, so freshness checks see the demo
as current. `demoLoaded(db)` is true once every stream has had a load of the whole year;
partial loads never set `last_full_at`.

With `BACKCAST_DEMO=on`, the worker queues a `demo.load` job on boot unless the demo is already
loaded. The queue is exclusive, so two workers booting together load it once. A load stopped
part way is retried: at once after a graceful stop, or when the job expires (five minutes) after
a crash. The quick start turns it on by default (pass `BACKCAST_DEMO=off` to skip
it); self-hosted compose leaves it off.
