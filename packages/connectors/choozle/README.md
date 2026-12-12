# Choozle connector

Reads daily campaign performance and pixel conversions from Choozle's Outbound Reporting API
(https://app.choozle.com/apidoc/), per day in UTC and in US dollars.

## Connecting

A login is a Choozle API profile's email and its secret key. The key is never sent: each run signs
the email and the current time (ISO 8601 with an offset) with it, as lowercase hex HMAC-SHA256,
posts the email, timestamp and signature to `/api/auth` as a form, and gets a token that lasts two
hours, sent on every call in a header named `token`. Choozle refuses a timestamp more than five
minutes off. A refused sign-in (401 "Request incomplete", Choozle's answer to a wrong email, a
wrong key and a bad clock alike) asks for new credentials. The login's identity is the email, in
lower case.

A connection's config is the `accountId`. Listing reads `/api/accounts`, every account the profile
can read. Every read checks the configured account is still in that list before asking for a
report: the API doesn't document its answer for an account out of reach, and an empty window read
as whole is one the load deletes stored rows against.

## Streams

| Stream                   | Grain | Key                                     | Notes                                                                                                                                           |
| ------------------------ | ----- | --------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `campaign_report_daily`  | day   | `campaignId`                            | Spend (`advertiser_cost`), impressions (`impressions_won`), clicks and auctions bid on (`impressions_bid_on`), with the campaign's name.        |
| `campaign_actions_daily` | day   | `campaignId`, `actionType`              | `pixel_<1-5>_post_click` and `pixel_<1-5>_post_view`, from `conversions<n>_pc` and `_pv`, valued by their `_rev` fields. Zero rows are dropped. |
| `ad_group_report_daily`  | day   | `campaignId`, `adGroupId`               | Re-cut of the campaign report by `ad_group_id` (the line item), with `ad_group_name` (ADR 0035).                                                |
| `ad_group_actions_daily` | day   | `campaignId`, `adGroupId`, `actionType` | Re-cut of the campaign actions by ad group.                                                                                                     |

All read `/api/reports` with `campaign_status=all`, so an archived campaign's history stays, in
spans of at most 31 days. Choozle answers one row per ad group per day; the campaign streams sum a
campaign's ad groups per day, and the ad group streams keep them. The streams of one sync share
one read of each window, held for that run only and keyed by login, account and window, so the ad
groups cost no request of their own on a regular sync. Their backfill reads its own chunks. A
report row with no ad group stays in the campaign totals and is left out of the ad group streams,
which log how many (`unfiled`). Amounts come as JSON numbers and counts now and then as strings, so
each is read as the decimal it prints as and summed as whole numbers of its smallest digit, never
through a float. An answer that isn't a list, a row for another account and a row outside the span
asked for each fail the run rather than be read.

Choozle reports in UTC, so both streams are UTC. Its conversions are post-view as well as
post-click, so a day's count grows after the day: both re-read the last 30 days every run.

Ratios (`cpm`, `cpc`, `ctr`, `cpa`, `win`) are never read: they can't be summed. Choozle's own
`conversions` is the sum of the ten pixel counts, so it isn't stored twice.

## Errors

At sign-in, 401 and 403 ask for new credentials (a wrong key, a bad clock, a disabled profile).
On a data call, 401 is a token to sign in for again and 403 no access to the account. Everywhere,
429 is a rate limit, 5xx and 408 transient, and anything else permanent. An account listed in a
shape the connector can't read fails as permanent, not as lost access.
