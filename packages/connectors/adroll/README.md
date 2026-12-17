# AdRoll connector

Reads daily campaign performance, and the conversions it drove, from AdRoll's GraphQL reporting
API, for one advertisable, in UTC days and the advertisable's own currency.

## Connecting

A login is an AdRoll app's client ID and secret with a refresh token from a person's sign-in at
`services.adroll.com/auth/authorize` (scope `all`, AdRoll's only one). The `refresh()` hook trades
the refresh token for a new access token through `POST https://services.adroll.com/auth/token`,
with the app's ID and secret in the form body. Access tokens last 24 hours and refresh tokens a
year. A refresh token is single-use: every refresh returns a new one, and the core saves it inside
the login's lock before the access token is used, so a spent token is never kept. A refused refresh
token (`invalid_grant`) asks for a new sign-in, while `invalid_client` (a wrong app secret) fails
without one. Every call sends the token in the `Authorization` header, never in a URL; the app's
public client ID goes in the URL as `apikey`, as AdRoll's examples send it. AdRoll names no user,
so logins are keyed by a fingerprint of the credentials.

The account picker lists the person's advertisables (`advertisable { forUser { eid name currency } }`)
with each one's currency. A connection's config is the `advertisableId`.

## Streams

| Stream                   | Grain | Key                        | Notes                                                              |
| ------------------------ | ----- | -------------------------- | ------------------------------------------------------------------ |
| `campaign_report_daily`  | day   | `campaignId`               | Impressions, clicks and cost, with the campaign's name.            |
| `campaign_actions_daily` | day   | `campaignId`, `actionType` | `click_through` and `view_through` conversions, each with revenue. |

Each run reads the advertisable's currency and campaigns
(`advertisable { byEID(advertisable) { currency campaigns { eid name } } }`), then
`campaign { byEIDs(eids) { metrics(start, end, currency) { byDate { ... } } } }` for 50 campaigns
and at most 31 days at a time. AdRoll's `end` is left out of the range, so each request asks for
the day after its last. Amounts are asked for in the advertisable's own currency. Click-through
(`clickThroughs`, `clickRevenue`) and view-through (`viewThroughs`, `viewRevenue`) conversions stay
separate actions, never added together; only click-through counts as purchases. The last 30 days are
re-read every run.

## Time zone

AdRoll's reference doesn't say which zone `byDate` days are in. The only zone it names for its date
ranges is UTC (`pastDays` counts back from `today_utc`), so the streams read UTC days. Re-check this
against a real advertisable before release.

## Fixtures

Built from documented requests and an assumed answer, not recorded: see `test/fixtures/README.md`.
Re-record them from a real advertisable before release.
