# Search Console connector

Reads a Google Search Console property through the Search Console API's Search Analytics query
(`searchconsole.googleapis.com`), web search only.

## Streams

| Stream                   | Grain | Key         | Measures                                       |
| ------------------------ | ----- | ----------- | ---------------------------------------------- |
| `search_by_device_daily` | day   | device      | clicks, impressions, average position          |
| `search_by_query_daily`  | day   | kind, query | clicks, impressions, average position (capped) |

Days are always Pacific, whatever the property. Search Console finalizes a day about three days
later, so both streams cover up to three days ago and re-read the last five. History goes back 16
months, which is all Search Console keeps.

The device stream is the totals. The query stream is a re-cut of it and never a source of totals:
Search Console withholds rare queries for privacy (often half the clicks), and each day keeps only
its top queries by clicks and by impressions (500 of each by default, `queryRowsPerDay` in the
config), folding the rest into one `(other)` row whose clicks, impressions and weighted position
add up exactly.

## Logins

A login is a Google OAuth grant with the `openid` and
`https://www.googleapis.com/auth/webmasters.readonly` scopes. Its credentials hold the OAuth
client id and secret with the refresh and access tokens. The login's identity is the Google
account id. Sites where the login is an unverified user are left out of discovery.
