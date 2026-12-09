# Klaviyo connector

Reads a Klaviyo account through its Reporting API, on API revision `2025-10-15`.

## Streams

| Stream                       | Grain | Key                    | Measures                                                                                   |
| ---------------------------- | ----- | ---------------------- | ------------------------------------------------------------------------------------------ |
| `campaign_performance_daily` | day   | campaign, send channel | recipients, delivered, bounced, opens, clicks, unsubscribes, conversions, conversion value |
| `flow_performance_daily`     | day   | flow, send channel     | the same                                                                                   |

Campaigns and flows are disjoint and add up. Days are in the account's time zone, and the
timeframe sent to Klaviyo runs from the account's midnight, so its daily buckets are the account's
days.

- Flows come from the flow series report, one row per flow, channel and day with any activity.
- Campaigns come from the campaign values report. Klaviyo reports a campaign only as totals,
  attributed to its send, which is what its own reports show, so each campaign is dated on its
  send day. Its opens, clicks and orders keep growing for weeks, so both streams re-read the last
  60 days.
- Counts are Klaviyo's totals, not its unique counts: a unique count is unique per day only, so
  it can't be summed across days.
- Conversions use the account's "Placed Order" metric unless the config names another
  `conversionMetricId`. Conversion value is in the account's currency, as an exact decimal.

## Logins

A login is a private API key (`pk_...`) with read access to accounts, campaigns, flows, metrics
and reports. A key reaches exactly one account, and the connection's `accountId` must match it.
The core identifies the login by a keyed fingerprint of the key.

## Limits

The reporting endpoints allow one request a second, two a minute and 225 a day per account. A
short throttle is waited out; a wait longer than five minutes stops the stream until Klaviyo says
it resets.
