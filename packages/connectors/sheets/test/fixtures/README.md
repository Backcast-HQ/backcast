# Sheets fixtures

These are not recordings. No Google account was connected when the connector was written, so
`recordings.json` is built by hand from the Sheets API v4 reference (`spreadsheets.get` and
`spreadsheets.values.get`) and Google's OAuth and OpenID Connect docs. Every id, title, name and
number in it is made up, and every address is `example.com`.

**Re-record before release** against a test spreadsheet, stripped of anything real, and confirm:

- `values.get` with `UNFORMATTED_VALUE` and `SERIAL_NUMBER` returns dates as serial numbers and
  leaves a trailing blank cell out of its row rather than sending `""`;
- the `fields` mask returns `properties.locale` in the `de_DE` form;
- a tab name with a quote in it is read through the doubled-quote A1 form.

`recordings.json` holds every exchange the tests replay through the SDK's `recordedHttp`, matched
on method and URL.
