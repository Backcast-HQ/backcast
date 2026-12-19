# LinkedIn Pages connector

Reads a LinkedIn company page's organic performance by day from LinkedIn's Community Management
API (`/rest`, version 202610), as ADR 0022 decides and ADR 0052 section 6 extends. In beta: built
from LinkedIn's reference, not yet synced from a real page.

## Connecting

A login is a LinkedIn app's client ID and secret with a member's refresh token, granted the
`r_organization_social`, `rw_organization_admin` and `r_basicprofile` scopes. The app has the
Community Management API product, which LinkedIn allows only alone on an app, so it's never the
LinkedIn Ads app; both are of the workspace's `linkedin` app kind, and the person picks which to
sign in through. The login is keyed by the member's id, from `/v2/me`. A connection's config is
the `organizationId`. Listing reads `organizationAcls?q=roleAssignee&role=ADMINISTRATOR&state=APPROVED`
(the pages the member is a super admin of), then each organization's `localizedName` and
`vanityName`.

The `/rest` client (version header, Rest.li 2.0, error sorting, token refresh) is LinkedIn Ads'
(`@backcast/connector-linkedin-ads`), shared because both read the same versioned API.

## Streams

| Stream           | Grain    | Reads                                                                                                               | Lands in                                           |
| ---------------- | -------- | ------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------- |
| `page_daily`     | day      | `organizationalEntityShareStatistics` and `organizationalEntityFollowerStatistics` by `DAY`, and the page's `posts` | `wh.social_account_daily`, `wh.social_posts`       |
| `page_followers` | snapshot | `networkSizes/{urn}?edgeType=COMPANY_FOLLOWED_BY_MEMBER`, and the organization's names                              | `wh.social_account_snapshot`, `wh.social_accounts` |

`page_daily` is UTC, re-reads 60 days, lags a day and backfills 364 days (LinkedIn refuses a range
starting more than 12 months back), 31 days a request. Each day takes impressions, clicks, likes
(every reaction), comments and shares from the share statistics, and the organic and paid follower
gains from the follower statistics. Each finder leaves out its own quiet days, so a day only one
reports holds 0 for the other's columns. Unique impressions and LinkedIn's engagement rate aren't
kept. The organic gain nets unfollows in, so it's the net change (gains and losses null), with the
paid gain apart.

`page_daily` also lists the page's posts (`q=author`, `sortBy=CREATED`, 100 a page, read back 92
days past the window for scheduled posts) and carries each published day's posts: the URN, the
commentary as people read it (little text format undone) cut to 300 characters, the publish time,
and a format from the content (image, video, document, carousel, link, poll, reshare, status).
Drafts and dark posts (`feedDistribution: NONE`, made for ads) are left out.

## Scopes and refusals

Each stream names the scopes it needs (`STREAM_SCOPES`): `page_daily` both organization scopes,
`page_followers` the admin one. A 403 is checked against the token's scopes through LinkedIn's
token introspection: a needed scope that's gone asks for a fresh sign-in, naming it, and stops only
that stream; with every scope in place, a 403 is lost access to the page. Otherwise LinkedIn Ads'
sorting: 429 waits, 401 asks for a new login, 5xx retries.

## For post snapshots (ADR 0052)

`postsByDay` returns the page's published posts with their URNs. A snapshot stream reads their
lifetime counters with `organizationalEntityShareStatistics?q=organizationalEntity` and
`shares=List(...)` / `ugcPosts=List(...)` (no `timeIntervals`), needing `r_organization_social`.
