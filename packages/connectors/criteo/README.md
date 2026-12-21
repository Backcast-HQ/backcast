# Criteo connector

Reads daily campaign and ad set performance, and the sales it drove, from Criteo's Marketing
Solutions API (statistics), for one advertiser, in the brand's reporting time zone and currency.

## Connecting

A login is a Criteo app's client ID and secret with a refresh token from a person's consent at
`consent.criteo.com/request` (the app's scopes are set in the Criteo Partners Portal, not in the
request). The `refresh()` hook trades the refresh token for a new access token through
`POST https://api.criteo.com/oauth2/token`, with the app's ID and secret in the form body, and keeps
a replaced refresh token if Criteo sends one. Access tokens last 15 minutes and refresh tokens 6
months; a refused refresh token (`invalid_grant`) asks for a new sign-in, while `invalid_client`
(a wrong app secret) fails without one. Every call sends the token in the `Authorization` header,
never in a URL. Criteo names no user, so logins are keyed by a fingerprint of the credentials.

The account picker lists the consent's advertisers (`GET /{version}/advertisers/me`). A
connection's config is the `advertiserId` and the `currency`. Criteo reports in whatever zone and
currency it's asked for, so a connection takes the brand's reporting zone (`brandZone`) and its
reporting currency (`brandCurrency`) when it's connected; Criteo converts its amounts into that
currency.

## Streams

| Stream                   | Grain    | Key                                     | Notes                                                                                                                                                                                                                                                                                                                              |
| ------------------------ | -------- | --------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `campaign_report_daily`  | day      | `campaignId`                            | Displays (impressions), clicks and spend, with the campaign's name.                                                                                                                                                                                                                                                                |
| `campaign_actions_daily` | day      | `campaignId`, `actionType`              | `sales_post_click_30d` and `sales_post_view_24h`, each with revenue.                                                                                                                                                                                                                                                               |
| `ad_group_report_daily`  | day      | `campaignId`, `adGroupId`               | Re-cut of the campaign report by ad set, with its name.                                                                                                                                                                                                                                                                            |
| `ad_group_actions_daily` | day      | `campaignId`, `adGroupId`, `actionType` | Re-cut of the campaign actions by ad set.                                                                                                                                                                                                                                                                                          |
| `settings_snapshot`      | snapshot | `level`, `objectId`                     | Each ad set's `schedule.activationStatus` and `bidding.costController`, from `POST /{version}/marketing-solutions/ad-sets/search` filtered to the advertiser, today, every 6 hours (ADR 0053). No campaign rows (no campaign status) and no budget (its currency isn't given). The warehouse compares a day's with the one before. |

Every stream posts to `/{version}/statistics/report` with `format: "json"`, the level's id and
name dimensions and `Day`, at most 31 days per request, both ends included. Post-click
(`SalesPc30d`, `RevenueGeneratedPc30d`) and post-view (`SalesPv24h`, `RevenueGeneratedPv24h`)
sales stay separate actions, never added together; only post-click counts as purchases. The last 30
days are re-read every run; the ad set streams do so every 6 hours.

## Fixtures

Built from documented requests and an assumed JSON answer, not recorded: see
`test/fixtures/README.md`. Re-record them from a real advertiser before release.
