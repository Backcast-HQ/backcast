---
"@backcast/db": minor
"@backcast/warehouse": minor
---

The warehouse has organic social tables, which every organic social provider shares (migration
0071, ADR 0022): accounts, posts, each account's daily totals, a capped daily re-cut by post with
a folded `(other)` row, and a snapshot of follower and post counts. A figure a platform doesn't
report is null, never 0. A mapping can now run a step after its load, in the same transaction.
Organic social uses it so a totals load recomputes each day's `(other)` row from the restated
totals, and the breakdown by post still adds up.
