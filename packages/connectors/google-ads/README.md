# Google Ads connector

Reads daily campaign performance and conversions per conversion action from the Google Ads API
(REST, v26), in the account's own time zone and currency.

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

Both re-read the last 30 days on every run, because Google keeps revising conversions that long.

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
