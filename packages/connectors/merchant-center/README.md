# Merchant Center connector

Reads a Google Merchant Center account through the Merchant API's `reports:search`, a MerchantQL
query over `product_performance_view` (ADR 0022). The Content API for Shopping shut down on
August 18, 2026, so only the Merchant API is used.

## Streams

| Stream              | Grain | Key                                       | Measures                                           |
| ------------------- | ----- | ----------------------------------------- | -------------------------------------------------- |
| `performance_daily` | day   | marketingMethod, customerCountry          | clicks, impressions, conversions, conversion value |
| `product_daily`     | day   | marketingMethod, customerCountry, offerId | the same, with each offer's catalog attributes     |

Days are the Merchant Center account's, in the zone recorded on the connection. Both streams
re-read the last 60 days, because a conversion lands on its click's date, weeks later. Each
window is asked a month at a time.

`performance_daily` is the totals. `product_daily` is a re-cut of it, never a source of totals:
Google doesn't document whether it withholds low-volume products from the product cut.

Every marketing method is stored: `ORGANIC` (free listings), `ADS` (Shopping ads) and
`AFFILIATE`. The catalog's `listing_` metrics read `ORGANIC` only, because Shopping clicks are
already in Google Ads. Google gives conversions for free listings only, so other rows carry
`null` conversions, never 0. Ratios Google offers (click-through rate, conversion rate) aren't
read: they're computed from the sums.

## Logins

A login is a Google OAuth grant with the `openid` and `https://www.googleapis.com/auth/content`
scopes (the Merchant API has no read-only scope). Its credentials hold the OAuth client id and
secret with the refresh and access tokens. The login's identity is the Google account id.

Discovery lists every account the Google user can open. An advanced account lists its
sub-accounts instead of itself.

The OAuth client's Google Cloud project must be registered with the Merchant API once, through
any Merchant Center account its registering user administers (`developerRegistration:registerGcp`). Until then every call fails with a 401 that names the
project; the connector reports it as "not registered", not as a login to sign in again.
