---
"@backcast/connector-youtube": minor
"@backcast/warehouse": minor
"@backcast/worker": minor
---

A YouTube connector (ADR 0022). It reads three streams for one channel:

- The channel's daily views, watch minutes, likes, comments, shares and subscribers gained and
  lost, in Pacific days, restated for 60 days.
- Each day's top 200 videos, with titles, formats (video, short or live) and lengths. An `(other)`
  row holds the rest of the day.
- The channel's subscriber and public video counts as read each day.

The streams land in the organic social tables, and the worker runs them.
