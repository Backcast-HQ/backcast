# YouTube fixtures

These are not recordings. They are built by hand from Google's documented response shapes
(YouTube Analytics `reports.query`, YouTube Data API `channels.list` and `videos.list`), with a
made-up channel id, made-up `Example` names, made-up video ids and made-up numbers. Nothing here
comes from a real YouTube channel.

They follow what the documentation says the API sends: a report's rows as positional arrays named
by `columnHeaders`, metrics as JSON numbers, Data API counts as strings.

Before release, re-record them from a Backcast dev channel and strip tokens, ids and titles, so
the contract tests run against what YouTube actually sends.

`recordings.json` holds every exchange the contract test replays. A recording names a URL without
its query and the parameters a request must have; the first that matches answers. A recording
naming fewer parameters stands for every other request it matches: the connection check's day and
backfill's older windows, which return no rows.
