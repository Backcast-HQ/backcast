# LinkedIn Pages fixtures

These responses are **made up and built by hand from LinkedIn's Community Management API
reference** (version 202610), not recorded from a real page: none was available when the connector
was written. Every id, name, token and number is made up (organizations `10000001` "Demo Company"
and `10000002` "Demo Outlet", member `demoMember1`, tokens `demo-*`). The day-by-day values follow
a formula in the throwaway script that wrote `recordings.json`, so the tests can compute them.

`recordings.json` holds, for 2026-09-01 to 2026-12-06:

- `/v2/me`, `organizationAcls` (both organizations, ADMINISTRATOR, APPROVED), each organization,
  and `networkSizes` for `10000001`.
- `organizationalEntityShareStatistics` by `DAY`, leaving out every 17th day from day 5, and
  `shareCount` where it's 0.
- `organizationalEntityFollowerStatistics` by `DAY`, leaving out every 13th day from day 3, with
  organic gains from -2 to 4.
- `posts` by author: an album, a scheduled article, a video (a `ugcPost`), a dark post, a draft, a
  poll, and an older text post.
- `organizationalEntityShareStatistics` with `shares=List(...)` and with `ugcPosts=List(...)` and
  no time range: each post's lifetime totals (the dark post's too, which the connector never asks
  for), one element a post naming it by `share` or `ugcPost`, `shareCount` left out where it's 0.

`test/replay.ts` matches a request by its method, path and query other than `timeIntervals`,
`start` and `count`, then cuts statistics to the time range asked for and lists to the page asked
for, as LinkedIn's server would. A `shares` or `ugcPosts` list matches a recording that gives it as
`List`, cut to the posts the list names.

## What the reference leaves open, and these fixtures assume

- **The one-product rule.** That an app with the Community Management API can have no other
  product, so it's never the LinkedIn Ads app (ADR 0022 asked the connector PR to confirm it; the
  docs say so, and a real app review should).
- **Refresh tokens.** That LinkedIn issues refresh tokens to apps with the Community Management
  API, as it does with the Advertising API. Without one, signing in fails.
- **`r_basicprofile`.** That the Community Management API product brings it, so `/v2/me` names
  the member.
- **Scopes per finder.** That share statistics and posts need `r_organization_social`, and follower
  statistics, `networkSizes` and the organization lookup `rw_organization_admin`.
- **Refusals.** That a missing scope or role is a 403, and that `POST oauth/v2/introspectToken`
  with the app's ID and secret returns `active` and a comma-separated `scope`.
- **Daily elements.** That `DAY` statistics come one element a UTC day, with `timeRange` in epoch
  ms, that a finder leaves out a day with nothing, and that an element may leave out a count of 0.
- **Range per request.** That 31 days a request is accepted; the reference names no limit.
- **Organic gain.** That `organicFollowerGain` nets unfollows in (it can be negative), so it's the
  net change. A real page should confirm it against `networkSizes` from one day to the next: if
  it's gross, it belongs in `followersGained` instead.
- **Posts.** That `sortBy=CREATED` lists newest created first, that `start` and `count` page it,
  that `lifecycleState` and `distribution.feedDistribution` tell drafts and dark posts, and that a
  post's content (`media.id` by URN type, `multiImage`, `carousel`, `article`, `poll`) gives its
  format. Whether `X-RestLi-Method: FINDER` is needed; the connector doesn't send it.
- **`organizationAcls`.** That elements name the page as `organization`.
- **Post statistics.** That the share statistics finder with `shares=List(...)` or
  `ugcPosts=List(...)` and no `timeIntervals` gives each post's lifetime totals, one element a post
  naming it by `share` or `ugcPost`, that one request takes 20 URNs of one kind, that
  `uniqueImpressionsCount` is the members a post reached, that a post's counts are organic, and
  that a post it can't report on is left out or refuses the request with 400.

**Before the Beta label comes off, re-record every file here from a real company page** (through
an app with the Community Management API, signed in as a super admin): check each assumption
above, strip the tokens, ids, names and post text, and check the connector still passes.
