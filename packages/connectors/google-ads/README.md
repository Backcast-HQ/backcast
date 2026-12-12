# Google Ads connector

Reads daily campaign performance, conversions per conversion action, and the same performance by
ad group (and Performance Max asset group), ad and device from the Google Ads API (REST, v26), in
the account's own time zone and currency (ADR 0035).

## Connecting

A login is one Google user's OAuth grant with the `https://www.googleapis.com/auth/adwords` and
`openid` scopes. Its credentials hold the OAuth client id and secret, the refresh token, the
and the current access token. No developer token: Google retired them on 2026-09-09, and the
connector never sends one, even from a login saved with one. API access belongs to the Google
Cloud project that owns the OAuth client, at that project's access level: Test (test accounts
only), Explorer, Basic or Standard ([access levels](https://developers.google.com/google-ads/api/docs/api-policy/access-levels)).
Access tokens refresh automatically.
The login's identity is the Google account id, so adding the same Google user twice updates the
one login.

Discovery lists every non-manager account the login reaches, directly or under a manager. A
connection's config is the account's 10-digit `customerId` and, for an account reached through a
manager, that manager as `loginCustomerId`. When `loginCustomerId` is left out and Google refuses
the account itself, the connector tries each customer the login was granted directly, and keeps
the manager that works for the rest of the process.

## Streams

| Stream                       | Grain | Key                                | Notes                                                                                                                                                                                           |
| ---------------------------- | ----- | ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `campaign_performance_daily` | day   | `campaignId`                       | Impressions, clicks, cost (micros) and primary conversions with their value, matching the Google Ads UI.                                                                                        |
| `conversion_action_daily`    | day   | `campaignId`, `conversionActionId` | A re-cut of the campaign rows by conversion action. `conversions` include secondary actions; `primaryConversions` are the campaign's own conversions split by action. Never summed with totals. |
| `ad_group_daily`             | day   | `campaignId`, `adGroupId`          | A re-cut of the campaign rows by ad group, and by asset group (`adGroupType` `ASSET_GROUP`) for Performance Max. Asset groups have no video counts.                                             |
| `ad_daily`                   | day   | `campaignId`, `adGroupId`, `adId`  | A re-cut by ad, with its name (else first headline, else type and id), type and first final URL without query string or fragment.                                                               |
| `device_daily`               | day   | `campaignId`, `device`             | A re-cut by `segments.device`; Google's `UNKNOWN` and `UNSPECIFIED` are summed into `OTHER`.                                                                                                    |

Every stream re-reads the last 30 days, because Google keeps revising conversions that long. The
campaign streams run on every sync; `ad_group_daily`, `ad_daily` and `device_daily` set
`everyHours: 6`.

Video counts and engagements come back as 0 on campaign types that can't serve video. The
connector lands them as Google sent them, with each row's `channelType`, and the warehouse mapping
keeps them only for Video, Demand Gen, Display and Performance Max. Quartiles are landed as
Google's rates (shares of impressions); the mapping stores rate times impressions. A rate just
past 0 or 1 is held to it, so one slip in Google's estimate can't fail the campaign read.

`wh.ads` is keyed by ad id. An ad Google shares between ad groups keeps its facts per ad group in
`wh.ad_daily`, but its names row holds the last ad group it was read under: join facts to their
ad group through `wh.ad_daily`, never `wh.ads.ad_group_id`. A final URL an ad later loses stays on
its names row, as every name does when the platform leaves it out.

## Errors

- A login Google no longer accepts (revoked, expired grant) asks for a reconnect.
- An account the login can't open, directly or through a manager, is access denied: the sync moves
  to the connection's next login.
- A canceled account fails the stream without retrying.
- A Cloud project with only Test access (`CLOUD_PROJECT_NOT_APPROVED_FOR_PRODUCTION`) fails with
  `CloudProjectNotApprovedError`, a permanent error whose message says the project needs Explorer,
  Basic or Standard access and links Google's access levels page. Discovery and `check` report it
  instead of skipping accounts or trying managers.
- A burst rate limit waits Google's retry delay; the Cloud project's spent daily operations park
  the stream until they refill.
