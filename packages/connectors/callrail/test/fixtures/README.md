# CallRail fixtures

`recordings.json` is **built by hand from CallRail's public API v3 reference**
(https://apidocs.callrail.com/), not recorded from a live account: no CallRail key was available
when the connector was written. Every id, name, phone number and figure is made up (the account
`ACC0000000000000000000000000000a1` "Example Agency" with the companies "Example HVAC", active, in
`America/Denver`, and "Example Dental", disabled; three trackers on Example HVAC; the made-up key
`0000demo0callrail0key0000000000`). Phone numbers are in the reserved 555-01xx range. The generator
is a short script kept outside the repo; edit the JSON directly for small changes.

It holds:

- the key's accounts (`/v3/a.json`) and each account's companies;
- the account's trackers: a source tracker (`google_ad_extension`), a session pool, and a disabled
  offline source tracker, each with tracking numbers the connector never reads;
- 184 calls from 2026-10-01 to 2026-12-20, some outbound, some voicemail, some scored and valued,
  with times just after midnight and just before it in Mountain time on both sides of the
  2026-11-01 change of offset, none on the 5th of each month, each carrying the default fields with
  a made-up caller's number, name and recording link, so tests can check none of them lands;
- 72 form submissions over the same days, with made-up form fields, emails and a form URL
  carrying an email in its query string.

`test/replay.ts` answers the connector's requests as CallRail's server would, as these fixtures
assume.

## What the reference leaves open, and these fixtures assume

A recording from a real account must confirm each of these (ADR 0049, "Amended at build"):

1. `start_date` and `end_date` on calls accept date-times with offsets, inclusive, and filter by
   each call's `start_time` instant.
2. Relative pagination answers `has_next_page` and a full `next_page` URL on `api.callrail.com`.
3. A call's `start_time` carries its offset. `value` comes as a number or a decimal string.
4. Calls marked spam: whether the list leaves them out, or lists them with `spam: true`. The
   connector drops any call with `spam: true` either way (open question 1).
5. Form submissions accept `start_date` and `end_date`, `sort=submitted_at` and `order=desc`, and
   page by `page` and `per_page`; `submitted_at` carries an offset (open question 6). The connector
   stops paging past the window and reads an offset-less time in the company's zone, so either
   answer works.
6. `fields` adds `form_name`, `lead_status` and `value` to a submission, and `first_form`, `source`,
   `medium` and `campaign` come by default.
7. A tracker's `type` is `source` or `session`, and a source tracker's `source.type` names its kind.
8. A company the key can't see answers 404 under `/v3/a/{account}/companies/{company}.json`; a key
   whose user has no API access answers 403.
9. How late teams score calls on a real account, which decides whether ADR 0002's 60-day window is
   enough (ADR 0049's restatement section).
