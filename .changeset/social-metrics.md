---
"@backcast/semantic": minor
"@backcast/core": minor
"@backcast/web": minor
---

Organic social metrics (ADR 0022): social impressions, video views, watch time, clicks, likes,
comments, shares and engagements, follower gains, paid gains, losses and net change, and the
follower count. Two rates count only the rows that report both of their parts: average view
duration and social engagement rate. The follower count adds up each account's latest count in the
period. A value that includes YouTube's rounded subscriber count carries a `rounded_count` warning.
