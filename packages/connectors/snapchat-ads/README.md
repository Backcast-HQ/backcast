# Snapchat Ads connector

Reads daily campaign, ad squad and ad performance, and the conversions it drove, from Snap's
Marketing API (v1), in the ad account's own time zone and currency.

## Connecting

A login is a Snap OAuth app's client ID and secret with a refresh token granted to it under the
`snapchat-marketing-api` scope. Access tokens last an hour; the `refresh()` hook trades the refresh
token for a new one through `POST https://accounts.snapchat.com/login/oauth2/access_token`, with
the app's id and secret in the form, and keeps a replaced refresh token if Snap sends one. A
refused refresh token (HTTP 400) asks for a new sign-in. The token is always sent in the
`Authorization` header, never in a URL. The login's identity is the member's `id` from `/v1/me`.

The account picker lists `/v1/me/organizations?with_ad_accounts=true`: every ad account in every
organization the member belongs to, paged by `paging.next_link` (followed only on Snap's API
host). A connection's config is the `adAccountId`, a UUID. Its zone is the ad account's
`timezone` and its currency the account's.

## Streams

| Stream                   | Grain    | Key                                             | Notes                                                                                                                                                                                                                                                                                                            |
| ------------------------ | -------- | ----------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `campaign_report_daily`  | day      | `campaignId`                                    | Impressions, swipe ups (as clicks), spend and video views, with the campaign's name and objective.                                                                                                                                                                                                               |
| `campaign_actions_daily` | day      | `campaignId`, `actionType`                      | `purchase`, `add_cart` and `sign_up`, each with its value. Zero rows dropped.                                                                                                                                                                                                                                    |
| `ad_squad_report_daily`  | day      | `campaignId`, `adSquadId`                       | Re-cut of the campaign stats by ad squad, with its name.                                                                                                                                                                                                                                                         |
| `ad_report_daily`        | day      | `campaignId`, `adSquadId`, `adId`               | Re-cut by ad, with its name; an unnamed ad is "Snapchat ad <id>".                                                                                                                                                                                                                                                |
| `ad_actions_daily`       | day      | `campaignId`, `adSquadId`, `adId`, `actionType` | Re-cut of the campaign actions by ad.                                                                                                                                                                                                                                                                            |
| `settings_snapshot`      | snapshot | `level`, `objectId`                             | Each campaign's `status` (its `daily_budget_micro` is a spend cap, not a budget), and each ad squad's `status`, `daily_budget_micro` and `bid_strategy`, from `/campaigns` and `/adsquads` without `read_deleted_entities`, today, every 6 hours (ADR 0053). The warehouse compares a day's with the one before. |

Every stream reads `GET /v1/adaccounts/{id}/stats` at `DAY` granularity with a `breakdown` of
`campaign`, `adsquad` or `ad`, and `omit_empty=true`. A request spans at most 31 days, its bounds
the ad account's own midnights written with the offset in force at each (so a span over a clock
change is still whole days), the end exclusive. When Snap answers that a response is too large
(`E9001`), the span is halved and asked again, down to one day.

Stats carry only ids, so each stream also reads the account's campaign list (and the ad squad and
ad lists below the campaign), deleted entities included, for names and parents. A campaign no
longer listed is named "Snapchat campaign <id>"; an ad squad or ad the lists can't place under a
campaign is left out of the re-cut and logged as `unfiled`, so the detail holds a little less than
the totals rather than failing the run (ADR 0035).

Each request asks for Ads Manager's default attribution, written out: 28 days after a swipe up and
1 day after a view, with conversions dated on the day of the ad (`action_report_time=impression`).
So the campaign streams re-read the last 28 days every run; the detail streams (ADR 0035) do so
every 6 hours.

Money is micro-currency, moved to an exact decimal; counts must be whole.

## Fixtures

Built from Snap's reference, not recorded: see `test/fixtures/README.md`. Re-record them from a
real ad account before release.
