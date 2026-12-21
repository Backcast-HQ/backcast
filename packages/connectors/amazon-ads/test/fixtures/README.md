# Amazon Ads fixtures

These responses are **built by hand from the Amazon Ads API reference** (profiles v2 and Reporting
v3), not recorded from a live profile: no Amazon Ads developer access was available when the
connector was written. Every id, name and number is made up (`Demo Seller`, `Demo Campaign 1`,
profile `1000000000000001`, report ids `00000000-0000-4000-8000-…`).

They follow the documented shapes: `/v2/profiles` returns an array of profiles with a numeric
`profileId`, `currencyCode`, an IANA `timezone` and `accountInfo` (`type` seller, vendor or
agency); `POST /reporting/reports` answers a `reportId` with status `PENDING`; `GET
/reporting/reports/{id}` answers `COMPLETED` with a signed S3 `url`; and the download is a
gzipped JSON array of records whose ids and counts are JSON numbers and amounts JSON decimals. The
report and profile bodies are kept as text so an id past 2^53 (campaign `300000000000000001`)
survives the fixture file; `replay.ts` gzips a download when it answers. The newest 30 days hold
two days of data; any other range answers an empty report.

**Before release, re-record every file here from a real Amazon Ads profile** (a sandbox profile
works), strip tokens, profile and account ids, names and search terms, and check the connector
still passes. Each recording lists the request it answers (`method`, `url`, and strings the
request body must contain).

The `sp/campaigns/list` and `sp/adGroups/list` exchanges (ADR 0053's `settings_snapshot`) are
made up from the Sponsored Products v3 reference. A real recording must confirm that
`budget.budget` comes as a bare JSON number in the profile's currency with `budgetType` `DAILY`,
that ids come as strings, and that `nextToken` pages the list.
