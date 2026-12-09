# Search Console fixtures

These are not recordings. They are built by hand from Google's documented response shapes
(Search Console API `searchanalytics.query`, `sites.get` and `sites.list`, the OAuth token and
OpenID userinfo endpoints), with a made-up `example.com` property, made-up queries and made-up
numbers. Nothing here comes from a real site.

Before release, re-record them from a Backcast dev property and strip tokens and site URLs, so the
contract tests run against what Search Console actually sends.

`recordings.json` holds every exchange the contract test replays, matched on method, URL and the
request body fields each recording names. The last two query recordings name no dates: they stand
for every other day, which Search Console answers with no `rows` at all.
