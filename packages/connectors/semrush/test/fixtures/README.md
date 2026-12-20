# Semrush fixtures

`recordings.json` is **built by hand from Semrush's public API reference**
(https://developer.semrush.com/api/), not recorded from a live account: no Semrush key was
available when the connector was written. Every domain, project, campaign, keyword and number is
made up (`example.com` with the competitor `rival.example`, project `1000001` "Example store" with
the Position Tracking campaign `1000001_20001`, project `1000002` for `other.example` with no
tracking, on the made-up key `0123456789abcdef0123456789abcdef`). The generator is a short script
kept outside the repo; edit the JSON directly for small changes.

It holds:

- the free unit balance (`/users/countapiunits.html`);
- `domain_rank_history` for both domains in the `us` database: 24 monthly lines, newest first,
  dated the 15th as the reference's example is;
- `backlinks_historical` for both domains: weekly points (Mondays) as Unix seconds, newest first,
  as the reference's example is;
- the project list (`filter=all`), the tracked project's campaign list, and its
  `tracking_position_organic` report: three keywords over 2026-10-01 to 2026-12-07, with no check
  on the 3rd of each month, one keyword dropping out of the top 100 (`0`) every fifth day and one
  never in it (`-`).

`test/replay.ts` answers the connector's requests as Semrush's server would: it pages text reports
by `display_offset` and `display_limit` (the limit counting the offset, as the reference says) and
the positions report by `display_offset` and `display_limit` over its keywords.

## What the reference leaves open, and these fixtures assume

A recording from a real account must confirm each of these (ADR 0022, "Amended at build"):

1. `domain_rank_history`'s newest line is the current month, dated the 15th, and each line is that
   month's figure. The connector dates it the month's 1st and writes only months that are over.
2. `backlinks_historical` returns points more often than monthly (the reference's example is
   weekly), newest first; the connector keeps each month's latest point. Its `score` column is the
   Authority Score.
3. `display_offset` pages both reports, and Semrush bills only the lines it returns.
4. The positions report's `Dt` lists only the days Semrush checked; a position outside the top 100
   is `0`, `-` or absent; `Vi` and `Tr` are per keyword and day; `Nq` is a string of digits. Read
   without a `url`, each date's map holds the campaign's own target alone.
5. The positions report bills per keyword returned, whatever its date range.
6. The project list's `url` is the project's domain, and `tools` names `tracking` when Position
   Tracking is set up.
7. Semrush's error strings (`ERROR 50 :: NOTHING FOUND` and the rest) come with HTTP 200 or a 4xx;
   the connector reads the body either way.
