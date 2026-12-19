# MNTN fixtures

These responses are **built by hand from MNTN's Reporting API 3.0 OpenAPI spec** (version 3.9.1,
https://api3.mountain.com/docs), not recorded from a live account: none was available when the
connector was written. Every id, name, key and number is made up (advertiser `12345` "Demo
Advertiser" on the key `demo-mntn-key`, advertiser `12346` "Demo CTV Advertiser" on
`demo-mntn-ctv-key`, campaigns `501` "Demo CTV" and `502` "Demo Retargeting").

`recordings.json` was written by a throwaway script. It holds:

- `GET /apilist` for each key. The first lists `Graph.Clicks`; the second, a CTV-only advertiser,
  doesn't, so its reads leave clicks null (ADR 0051).
- `POST /apidata` for each key's `AdvertiserInfo` query and its daily campaign query. Campaign
  `501` reports `0` clicks on the first key: MNTN's own number, stored as 0.

Every report is a POST to the same URL, so `test/replay.ts` matches a recording by method, URL,
the body's key and the set of columns asked for, then cuts the rows to the `begin` and `end` asked
for and pages them by `limit` and `offset`, as the server would. One recording answers every window
a sync or a backfill plans.

## What the spec leaves open, and these fixtures assume

- **Row keys.** The spec says each row "contains key-value pairs where keys are column names" and
  its example keys them by the column's alias (`Day`, `SoldImpressions`). These rows are keyed the
  same way (`Day`, `ID`, `Name`, `Spend`), with the `columns` metadata giving each alias. The
  connector also accepts `Table.Column` and the bare column name in any case.
- **Values.** Counts are JSON numbers; amounts are JSON numbers, now and then strings
  (`"640.00"`). Days are `YYYY-MM-DD`; a time after the date is accepted.
- **Grouping.** Putting `graph.day` and `campaigninfo.id` in `data` returns one row per campaign
  and day, without `sum`. If MNTN splits a campaign-day further, the connector sums the parts.
- **Dates.** `begin` and `end` are both included. `AdvertiserInfo` answers for any range, and a key
  reaches one advertiser.
- **Paging.** `limit`, `offset` and `sort: ["graph.day asc", "campaigninfo.id asc"]` page a report
  stably; a page shorter than `limit` is the last.
- **Advertiser.** `AdvertiserInfo.TimeZone` is an IANA name or a US abbreviation or Windows name;
  `AdvertiserInfo.Currency` an ISO code.
- **Errors.** A refused key answers 401 with a problem-details body (`INVALID_API_KEY`), as the
  spec's example shows.

**Before the Beta label comes off, re-record every file here from a real MNTN advertiser key**:
check the row keys, the value types, the grouping and whether a CTV-only advertiser's `/apilist`
offers `Graph.Clicks`, strip the key, ids and names, and check the connector still passes.
