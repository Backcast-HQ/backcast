---
"@backcast/connectors-sdk": minor
"@backcast/connector-okendo": minor
"@backcast/connector-judge-me": minor
---

Okendo and Judge.me reviews now restate their whole history every day, 20 years back, as ADR 0047
decided. A review of any age that's unpublished, deleted or re-rated leaves its day by the next
daily pass, and a new connection loads 20 years of reviews instead of ten. The connector SDK allows
a restatement window and backfill of up to 7,305 days (`MAX_WINDOW_DAYS`), up from 366 and 3,660,
and its contract tests check that a stream reading its whole history every pass has nothing older
to backfill.
