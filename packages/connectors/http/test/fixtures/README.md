# HTTP request fixtures

`api.ts` is not a recording of any real API: there is no one API to record, since the connector
reads whatever API a team configures. It is a small made-up reporting API whose records are
computed from their dates (two invented campaigns a day), answering each pagination mode (page
number, cursor, `Link` header, offset in a POST body) and each kind of login (a bearer token,
Basic auth, an OAuth2 client credentials token from a separate auth host). Every address is
`example.com`, and every token is a `fixture-` string.

When a team's real API turns up a shape these don't cover, add it here as made-up data in the
same shape, never the API's own answer.
