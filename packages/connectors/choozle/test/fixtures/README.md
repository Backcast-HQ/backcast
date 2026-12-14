# Choozle fixtures

These responses are **built by hand from the Outbound Reporting API reference**
(https://app.choozle.com/apidoc/), not recorded from a live account: none was available when the
connector was written. Every id, name and number is made up (`Demo Display`, account `4821`, the
API profile `api+demo@example.com`).

They follow the documented shapes, plus the twenty `conversions<1-5>_<pc|pv>[_rev]` fields live
rows carry beside `conversions`. Report rows are one per ad group per day; campaign `9001` has two
ad groups on each day, to exercise the sum. As in live rows, some counts come as strings (`"2"`,
`"2500"`) and amounts as JSON numbers. Campaign `9003` has a blank name, and account `4822` is
paused, to show a listed account that doesn't run.

`recordings.json` was written by a throwaway script from the connector's own requests, so the URLs
match what the connector asks for. The sign-in is a POST whose body (email, timestamp, signature)
isn't part of the match; the key never appears in a URL or a header.

**Before release, re-record every file here from a real API profile**, strip the token, ids and
names, and check the connector still passes.
