# CallRail connector

Reads a company's inbound calls and form submissions from CallRail's API v3
(https://apidocs.callrail.com/). Built to ADR 0049: counts per brand day, landed in `wh.call_daily`
and `wh.form_submission_daily`, with each tracker's name in `wh.call_trackers`. CallRail is its own
source; nothing here is added to another platform's figures.

## Connecting

A login is a CallRail user's API key, sent as `Authorization: Token token="<key>"`. The key reaches
everything its user can see, so the setup page recommends a reporting user limited to the brand's
company. It names no person, so the core fingerprints it (ADR 0010). CallRail's public reference
has no OAuth flow, so there's no workspace app.

`listAccounts` lists every company in every account the key reaches (an agency account holds one
per client). A connection's config is its `accountId`, `companyId` and the `currency` values are in,
the brand's reporting currency when it's connected (CallRail gives values none). The connection
takes the brand's reporting zone (`timeZone: null`). `check`, and every read, fetch the company under
its account, so a key that can no longer see it, or one from another account, fails the run.

## Streams

| Stream                  | Grain | Key                                 | Window  | Backfill               |
| ----------------------- | ----- | ----------------------------------- | ------- | ---------------------- |
| `call_daily`            | day   | tracker, source, medium, campaign   | 60 days | 25 months (CallRail's) |
| `form_submission_daily` | day   | form name, source, medium, campaign | 60 days | 25 months (CallRail's) |

Calls are read by relative pagination, 250 a page, asking `start_date` and `end_date` as date-times
with the brand zone's offsets, so the account's zone doesn't move a day's edges. Each call's
`start_time` is bucketed into the brand's day. Outbound calls, and calls marked spam where the list
says so, don't count. `fields` asks only for what's counted (`first_call`, `source`, `medium`,
`campaign`, `tracker_id`, `company_id`, `lead_status`, `value`); the default fields CallRail always
sends (the caller's number and name, the recording) are dropped in memory and never copied into a
row or a log. The account's trackers are read once per window for their names and kinds, never
their numbers.

Form submissions are asked by the same date range, sorted by `submitted_at` newest first, and the
read stops once a page passes the window's first day, so it's right whether or not CallRail applies
the dates. A `submitted_at` without an offset is read in the company's `time_zone`. Only the form's
name is kept, never its URL or fields.

A window older than CallRail's 25 months is cut to the first day it still keeps, and one wholly
older reads nothing. The client declares CallRail's 1,000 requests an hour, shared by every
connection on the same CallRail account; a 429 fails the run, which tries again on the next.
