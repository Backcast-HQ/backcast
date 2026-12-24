# TikTok fixtures

These responses are **made up and built by hand from TikTok's Accounts API reference** (API for
Business v1.3), not recorded from a real account: none was available when the connector was
written. Every id, name, token and number is made up (accounts `-000aDemoOpenIdForTests0000000001`
"Demo Roasters", a Verified Business Account, and `-000aDemoOpenIdForTests0000000002` "Demo
Bakery", a general account; posts `74000000000000000xx`; tokens `demo-*`). The day-by-day values
follow a formula in the throwaway script that wrote `recordings.json`, so the tests can compute
them.

`recordings.json` holds:

- `/tt_user/oauth2/token/` and `/tt_user/oauth2/refresh_token/` answers.
- `/business/get/` for each account: lifetime levels, tier flags, and daily `metrics` from
  2026-10-12 (Analytics turned on) to 2026-12-06, with fields the connector doesn't read
  (profile views, engaged audience, button clicks, demographics).
- `/business/video/list/`: 25 posts for the first account over two pages (cursor `1795000000`),
  videos, photos and a text post, one with a long caption and one with a blank one; none for the
  second.

`test/replay.ts` matches a request by its method, path, `business_id` and `cursor`, then cuts a
`/business/get/` answer to the fields asked for and its daily metrics to `start_date` to
`end_date`, as TikTok's server would.

## What the reference leaves open, and these fixtures assume

- **Token endpoints.** That `/tt_user/oauth2/token/` and `/tt_user/oauth2/refresh_token/` take a
  JSON body of `client_id`, `client_secret`, `grant_type` and `auth_code` (with `redirect_uri`) or
  `refresh_token`, answer in TikTok's envelope, and return `access_token`, `expires_in`,
  `refresh_token` and `open_id`, the refresh too.
- **Authorize URL.** That the account holder's sign-in is `www.tiktok.com/v2/auth/authorize/`
  with `client_key` (the app id), comma-separated `scope`, `response_type=code`, `redirect_uri`
  and `state`, and returns `code`.
- **Tier flags.** That `/business/get/` returns `has_advanced_access` and `is_business_account`
  when asked for as fields, as ADR 0050 reads TikTok's docs. Absent flags are read as the general
  tier, so nothing tier-bound is stored.
- **Daily metrics.** That each `metrics` element carries its `date` without asking for it, that
  `followers_count` there is that day's total beside the lifetime one at the top level, and that a
  tier's missing metrics come back (and are dropped) rather than failing the request.
- **Profile without dates.** That `/business/get/` without `start_date` and `end_date` answers
  with the profile fields (for listing and describing the account).
- **Post list.** That `/business/video/list/` takes `max_count` up to 20 and `cursor`, lists
  newest first, and returns `videos`, `cursor` and `has_more`, with `create_time` in unix seconds,
  `media_type` and `video_duration` in seconds, and `share_url` when asked for (ADR 0054; the
  text post has none here, to cover a post without one). Whether photo posts count in
  `video_views` is unknown.
- **Look-back.** Whether day 60 itself is accepted: the connector asks 59 days back at most.

**Before the Beta label comes off, re-record every file here from a real account** (signed in by
its holder through an app with the TikTok Accounts permission): check each assumption above,
strip the tokens, ids, names and captions, and check the connector still passes.
