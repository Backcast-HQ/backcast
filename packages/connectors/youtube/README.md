# YouTube connector

Reads one YouTube channel's organic performance through the YouTube Analytics Query API, and its
names and subscriber count through the YouTube Data API (ADR 0022). Every report addresses
`channel==<id>`, never `MINE`, so a grant can't silently report another channel.

## Streams

| Stream             | Grain    | Key                                   | Measures                                                                         |
| ------------------ | -------- | ------------------------------------- | -------------------------------------------------------------------------------- |
| `channel_daily`    | day      | channelId                             | views, watch minutes, likes, comments, shares, subscribers gained and lost       |
| `video_daily`      | day      | channelId, videoId                    | the same, for each day's top 200 videos, plus `(other)` with the rest of the day |
| `traffic_daily`    | day      | channelId, trafficSource, contentType | views and watch minutes from each traffic source, for each content type          |
| `channel_snapshot` | snapshot | channelId                             | subscribers (rounded by YouTube), public videos                                  |

Days are Pacific: YouTube Analytics reports midnight to midnight Pacific time. YouTube trails by
about two days, so both daily streams stop two days back.

- `channel_daily` is the totals. It re-reads 60 days in one request and backfills a year.
- `video_daily` is a capped re-cut of it, never a source of totals. YouTube's per-video report
  drops views it won't attribute to a video, takes no `day` dimension and returns at most 200
  videos, so it's asked a day at a time and only the last 7 days are re-read. Each day gets one
  `(other)` row: the channel's day less the listed videos, which may be negative after YouTube
  removes invalid views. Each `channel_daily` load recomputes `(other)` for older days from the
  restated totals.
- Post snapshots (ADR 0052) aren't a stream: each `video_daily` load recomputes the videos' running
  totals at each snapshot age (0 to 30, 60, 90 days) into `wh.social_post_snapshot`, from the first
  day of the window on (`snapshotVideos` in `packages/warehouse`). Only videos published on or
  after the first day loaded get them.
- A video's format (`video`, `short`, `live`) comes from YouTube's `creatorContentType`. If
  YouTube refuses that dimension beside `video`, the read asks without it: a live stream is still
  named from the video's live details, and anything else has no format.
- `traffic_daily` is an uncapped re-cut of the totals: every traffic source (YouTube's
  `insightTrafficSourceType`, lowercased, such as `yt_search` or `related_video`) and content type
  (`video`, `short`, `live`, `story`, or `unspecified`) of the day, so it adds up to the channel's
  views and watch minutes. The report has no likes or subscribers. It re-reads 60 days like the
  totals, a window at a time; a window that fills a 200-row response is read again in halves. If
  YouTube refuses `creatorContentType` beside the source, every row is `unspecified`.
- `channel_snapshot` reads today's subscriber count. The Data API rounds it down to three
  significant figures, so it's approximate, and it's null when the channel hides it. The daily
  gains and losses are exact.

Averages and rates YouTube offers (average view duration, view percentage) aren't read: they're
computed from the sums. Thumbnail impressions exist only in the bulk Reporting API, which covers
the 30 days before a job is made, so they're out.

## Logins

A login is a Google OAuth grant with `openid`, `https://www.googleapis.com/auth/youtube.readonly`
and `https://www.googleapis.com/auth/yt-analytics.readonly`. Its credentials hold the OAuth client
id and secret with the refresh and access tokens. The login's identity is the Google account id.

A grant covers one channel: signing in with a Brand Account picks its channel at Google's consent
screen. Discovery lists the channels the grant owns. A brand with two channels makes two grants.
The app must be published ("In production"): Google expires refresh tokens from apps in Testing
after 7 days.
