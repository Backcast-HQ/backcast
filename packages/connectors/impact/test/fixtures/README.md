# Impact.com fixtures

`recordings.json` is **built by hand from Impact.com's public Brand API reference**
(https://integrations.impact.com/impact-brand/reference, read December 24, 2026), not recorded
from a live account: no Impact account was available when the connector was written. Every id,
name, order, customer and figure is made up: the account `IR0000000000000000000000000000001` with
the made-up token `0000demo0impact0token0000000000`, three programs ("Example Store US" in USD,
"Example Store CA" in CAD, and "Example Store Creators", in setup with no actions), and four
partners. IP addresses are in the documentation range 192.0.2.0/24 and emails at `example.com`.
The generator is a short script kept outside the repo; edit the JSON directly for small changes.

It holds:

- the account's programs (`GET /Advertisers/{AccountSID}/Campaigns`, key `Campaigns`);
- 346 actions across the two live programs (`GET /Advertisers/{AccountSID}/Actions`, key `Actions`) from
  2026-09-01 to 2026-12-20, with every field of the reference's Action schema: those older than 45
  days approved or reversed, newer ones pending or reversed; none on the 5th of each month; some
  just after and just before midnight in Mountain time on both sides of the 2026-11-01 change of
  offset, with `EventDate` in Pacific time; each with a made-up order id, customer id, location,
  IP address, promo code and note, so tests can check none of them lands;
- a partner renamed in its three newest actions.

`test/replay.ts` answers the connector's requests as Impact's server would, as these fixtures
assume.

## What the reference leaves open, and these fixtures assume

A recording from a real account must confirm each of these (ADR 0056, "Amended at build"):

1. `ActionDateStart` and `ActionDateEnd` accept date-times with offsets, inclusive, filter by each
   action's `EventDate` instant, and refuse a range over 45 days (the reference states the limit
   for `StartDate` and `EndDate`; the connector keeps every range to 44 brand days either way).
2. Lists page with the `@`-prefixed attributes the Partner API's pagination page documents, and
   `@nextpageuri` is a path on `api.impact.com`, empty on the last page. The reference gives the
   Actions page size as 20,000 by default; the connector leaves it at the default.
3. `EventDate` carries its offset. The reference types `Amount` and `Payout` as numbers and the ids
   as integers; the fixtures send some of each as strings, as Impact's JSON is known to, and the
   connector reads both.
4. `State` is `PENDING`, `APPROVED` or `REVERSED`. Every action has a `MediaPartnerId` and a
   `Currency`; one without either fails the run rather than being guessed at.
5. A program in any state can be asked for its actions (one in setup answers none).
6. A wrong SID or token answers 401; a token without access answers 403; the hourly limit answers
   429 with `Retry-After`.
7. No endpoint the reference documents returns a program's locking period, so the restatement
   window is the 90 days ADR 0056's answer 2 sets for that case.
