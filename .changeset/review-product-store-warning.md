---
"@backcast/core": minor
"@backcast/semantic": minor
"@backcast/web": patch
"@backcast/docs": patch
---

A breakdown of reviews by product now says it leaves Judge.me's store reviews out (ADR 0047), with
a `not_by_dimension` warning whose new `left_out` field names them (`review.subject` `store`).
Charts show it as a notice. A `review.subject` filter that keeps store reviews out already, or an
app with no store reviews in range, gets no warning.
