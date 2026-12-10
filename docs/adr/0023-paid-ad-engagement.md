# 0023. Paid ad engagement on the ad facts

- Status: Accepted
- Extends: [0002](0002-warehouse.md): adds engagement counts to `wh.ad_campaign_daily`, and
  [0009](0009-semantic-layer-and-query-api.md): adds catalog inputs and metrics over them.
- Date: 2026-12-09

## Context

`wh.ad_campaign_daily` holds impressions, clicks, spend and (for Google) conversions per campaign
and day. TikTok and LinkedIn ads also report engagement that the people we report to ask about:

- TikTok: video plays (`video_play_actions`), 2-second, 6-second and 100% watches, likes, comments,
  shares and follows.
- LinkedIn: video views, likes (reactions), comments, shares, follows, and `totalEngagements`
  (Campaign Manager's "Engagements": clicks, reactions, comments, shares and follows together).

Meta and Google report some of the same (video views, post engagement). These are additive daily
counts, unlike reach. The catalog already lists `engagements` as an input, but it's unbound (no
warehouse table yet), so `engagement_rate` answers null with a warning.

The TikTok and LinkedIn connectors (in PRs #81 and #86) land these counts in their raw rows, so
they can be loaded from raw once wh has a place for them. Nothing reads them today.

Company-page and other organic social stats are out of scope here; ADR 0022 covers them.

## Decision

- Add nullable count columns to `wh.ad_campaign_daily`: `video_views`, `likes`, `comments`,
  `shares`, `follows` and `engagements`. Null means the platform doesn't report that count, never
  zero (as `conversions` is null for Meta).
  - `video_views` is each platform's own play or view count: TikTok's `video_play_actions` and
    LinkedIn's `videoViews`. Watch-depth counts (TikTok's 2s, 6s and 100%) stay in raw until a
    report needs them.
  - `engagements` is the platform's own engagement total where it has one (LinkedIn's
    `totalEngagements`). Where it doesn't (TikTok), it's null, not a sum Backcast makes up: the
    platforms count different things.
- Add catalog inputs on those columns: `paid_engagements`, `video_views`, `likes`, `comments`,
  `shares` and `follows`, each with direction up. The catalog's existing `engagements`, `reach`
  and `engagement_rate` stay as they are, unbound: ADR 0022 names organic engagement
  `social_engagements`, so paid, organic and the generic key never sum.
- Add derived metrics, each a ratio of sums, never stored: cost per video view
  (spend / `video_views`, direction down), cost per paid engagement (spend / `paid_engagements`,
  direction down) and paid engagement rate (`paid_engagements` / impressions, direction up).
- Those rates read paired rows: spend or impressions count only on rows that report the
  engagement count. A brand on Meta and LinkedIn gets LinkedIn's cost per engagement, not Meta's
  and LinkedIn's spend over LinkedIn's engagements.
- A migration adds the columns, with up and down tests. Each connector's mapping fills them from
  then on. History already in raw loads through a replay of the raw rows into wh, with no call to
  the platforms and no full resync.

## Consequences

- TikTok and LinkedIn reports can show the engagement numbers their own ad managers show.
- `engagement_rate` still needs reach, which isn't additive across days and stays out (ADR 0002:
  stored at the platform's own period if ever).
- Meta and Google can fill the same columns later without another contract change.
- Mixed sources: a brand with Meta (null engagements) and LinkedIn (some) shows LinkedIn's counts
  alone. Nothing yet warns that other sources don't report them; such a warning is later work.
- `follows` counts follows credited to ads. It overlaps ADR 0022's `followers_gained_paid`, the
  same follows seen from the company page, so the two are never summed: each is its own input.

## Settled at acceptance

A maintainer accepted this ADR on December 9, 2026, and settled its two open questions:

- **Paid and organic engagements are separate inputs.** Ads use `paid_engagements` and organic
  social uses `social_engagements` (ADR 0022), so the two never sum. A cross-channel total can be
  a formula metric later if anyone wants it.
- **TikTok's `engagements` stays null.** Backcast doesn't invent a total the platform doesn't
  report. TikTok's likes, comments, shares and follows are still there to show on their own.
