# Klaviyo fixtures

These are not recordings. They are built by hand from Klaviyo's documented JSON:API response
shapes (accounts, metrics, flows, campaigns, the campaign values report and the flow series
report), with made-up ids, names and numbers and an `example.com` sender. Nothing here comes from
a real account.

Before release, re-record them from a Backcast dev account on revision `2025-10-15` and strip the
key and ids. Two things to confirm against real responses: how the flow series writes its
`date_times` (the connector reads each as a day in the account's zone, whether Klaviyo writes the
local offset or UTC), and that a timeframe ending at the current time is accepted.

`recordings.json` holds every exchange the contract test replays, matched on method, URL and the
request body fields each recording names; a URL ending in `*` matches any URL it starts. The
catch-all campaign list and the last flow series recording stand
for every other filter and window, which Klaviyo answers with nothing.
