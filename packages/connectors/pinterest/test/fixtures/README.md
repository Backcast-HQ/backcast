# Pinterest fixtures

These responses are **made up and built by hand from Pinterest's API v5 OpenAPI description**
(v5.32.0) and organic reporting guide, not recorded from a real profile: none was available when
the connector was written. Every id, name, token and number is made up (profiles `1000000000001`
"Demo Roasters", the login's own, `1000000000002` "Demo Tea House", read through ad account
`549000000002`, and `1000000000003`, a personal profile; ad accounts `5490000000xx`; tokens
`demo-*`). The day-by-day values follow a formula in the throwaway script that wrote
`recordings.json`, so the tests can compute them.

`recordings.json` holds:

- `/oauth/token` (a refresh).
- `/user_account`, the login's own and through each of four ad accounts: its own, a shared
  business's, a personal profile's, and one refused with a 403.
- `/ad_accounts?include_shared_accounts=true`, the four ad accounts.
- `/user_account/analytics` with `content_type=ORGANIC`, `source=ALL` and
  `from_claimed_content=BOTH`, for the login's own profile and through `549000000002`: days from
  2026-09-08 to 2026-12-07, `BEFORE_ACCOUNT_CLAIMED` before 2026-09-12, `ESTIMATE` on 2026-12-05
  and 2026-12-06, `PROCESSING` on 2026-12-07. The shared profile's days carry `VIDEO_MRC_VIEW`
  and `VIDEO_V50_WATCH_TIME`; the own profile's don't.

`test/replay.ts` matches a request by its method, path and query other than `start_date`,
`end_date`, `page_size` and `bookmark`, then cuts analytics to `start_date` to `end_date`, as
Pinterest's server would.

## What the reference leaves open, and these fixtures assume

- **Response shape.** That account analytics come keyed `all` (no split) with `daily_metrics` of
  `date`, `data_status` and a `metrics` map.
- **No `metric_types`.** That leaving it out returns every metric, and whether that includes
  `VIDEO_MRC_VIEW` by day (ADR 0050 asks; until a real profile shows it does, video views aren't
  bound to a catalog metric).
- **Estimates.** How long a day stays `ESTIMATE` before `READY` isn't recorded.
- **Business Access roles.** Which roles read a shared profile's analytics through
  `ad_account_id`: the account endpoint names none. A refusal is a 403, sorted as lost access.
- **`account_type`.** That `BUSINESS` marks a business profile, and `PINNER` a personal one.
- **Look-back.** Whether day 90 itself is accepted: the backfill reaches 89 days back.

**Before the Beta label comes off, re-record every file here from a real business profile**,
and through a shared ad account: check each assumption above, strip the tokens, ids and names,
and check the connector still passes.
