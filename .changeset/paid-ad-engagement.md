---
"@backcast/db": minor
"@backcast/warehouse": minor
"@backcast/semantic": minor
---

Add paid ad engagement (ADR 0023): video views, likes, comments, shares, follows and the
platform's engagement total on each ad campaign day, from TikTok and LinkedIn, with cost per video
view, cost per paid engagement and paid engagement rate. Each rate counts spend and impressions
only on the rows that report its count. The upgrade fills history already synced from raw, with no
new reads from the platforms.
