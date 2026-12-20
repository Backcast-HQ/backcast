---
"@backcast/semantic": minor
"@backcast/core": minor
"@backcast/web": patch
"@backcast/docs": patch
---

Product review metrics from Okendo and Judge.me (ADR 0047, binding ADR 0022's review metrics): **New reviews**, **New review rating**, **Reviews** (every review to date), **Review rating** (the rating of all of them) and **New verified reviews**, each asked for as one app's own (`new_reviews@okendo`, `new_reviews@judge-me`) and never added together. Ratings are ratios of summed stars over summed reviews, never averages of averages. The catalog gains the `cumulative` aggregation for running totals: a period's value counts every day up to its last, so totals never add up across periods, and there's no data before the first review. New breakdowns `review.rating` (1 to 5 stars), `review.subject` (product or store) and `review.product`, usable in fields like every dimension. Metric reference docs gain a Reviews page.

Upgrade: none.
