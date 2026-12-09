# GA4 connector

Reads a Google Analytics 4 property through the Data API (`v1beta`) and the Admin API (`v1beta`).

## Streams

| Stream                      | Grain | Key                           | Measures                                                                              |
| --------------------------- | ----- | ----------------------------- | ------------------------------------------------------------------------------------- |
| `sessions_by_channel_daily` | day   | channel group, source, medium | sessions, engaged sessions, page views, key events, total revenue, engagement seconds |
| `key_events_daily`          | day   | channel group, event name     | key events (a re-cut of the sessions stream's key events: never summed with it)       |

Days are in the property's time zone, recorded on the connection. Revenue is in the property's
currency, as an exact decimal. Both streams re-read the last 7 days on every run, because GA4 keeps
processing for a few days.

## Logins

A login is a Google OAuth grant with the `openid` and
`https://www.googleapis.com/auth/analytics.readonly` scopes. Its credentials hold the OAuth
client id and secret with the refresh and access tokens, because refreshing needs the client. The
login's identity is the Google account id.

## Limits

- GA4 refuses a request with more than ten metrics; larger reports are split and joined.
- Each property has daily and hourly token quotas shared by every app reading it. When one runs
  out, the stream waits for the reset (midnight Pacific for the daily quota) instead of retrying.
- A report GA4 samples is read again one day at a time. Anything still sampled or thresholded is
  loaded and logged, since the Data API has no unsampled alternative.
