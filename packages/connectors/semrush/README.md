# Semrush connector

Reads SEO figures from Semrush's Standard (Analytics) API v3 and Projects API v3
(https://developer.semrush.com/api/). Built to ADR 0022's Semrush section, landing in the SEO
tables as ADR 0036 shapes them, with `provider` `semrush` on every row.

## Connecting

A login is the Semrush account's API key, from Subscription info, then API units. It needs a plan
with API access (Business) and API units bought on top: Backcast doesn't resell rank data, so the
key is the team's own in every edition. The key is sent as the `key` query parameter, as Semrush
requires, and never logged or put in an error. It names no person, so the core fingerprints it
(ADR 0010).

`listAccounts` lists the domains of the account's projects (100 units); any other domain is typed
in. A connection's config is its `domain`, the `market` (a Semrush regional database, `us` by
default) and the `competitors` saved on the brand, copied in whenever the brand's list changes.
`check` reads the key's unit balance, which is free, and says what's missing when there's no
access or no units.

## Streams

| Stream              | Grain | Window                    | Every | Cost (API units)                         |
| ------------------- | ----- | ------------------------- | ----- | ---------------------------------------- |
| `domain_monthly`    | month | the month before and this | week  | 10 a line, a line a month, per domain    |
| `backlinks_monthly` | month | the month before and this | week  | 40 a point, per domain                   |
| `position_tracking` | day   | 35 days                   | week  | 100 a project list, 100 a keyword a read |

The monthly streams read the brand's own domain and each competitor saved on the brand (`role`
`own` or `competitor`), page their history from the newest back to the window, and write only
months that are over, dated the 1st. Backlinks take each month's latest point. A backfill reads 12
months; pages already bought in the process are reused for six hours, so a backfill's windows don't
buy the newer lines again.

Position Tracking reads only the campaigns of projects set up in the account for the connection's
domain. With none, the stream fails with words saying so, and the other streams carry on: missing
access is never shown as no rankings. Each read bills every keyword, whatever its range, so it
reads weekly over 35 days (Signal's cadence), and its history is one more 30-day read.

Before any stream spends, it reads the key's balance and doesn't start a read the balance can't
pay for: the stream waits a day (`quota_exhausted`) instead.
