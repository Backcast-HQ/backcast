---
"@backcast/semantic": minor
"@backcast/core": minor
"@backcast/web": minor
---

Ad metrics split below the campaign (ADR 0035) by `ad.ad_group`, `ad.ad`, `ad.ad_type`,
`ad.landing_page`, `ad.device`, `ad.keyword`, `ad.match_type`, `ad.search_term` and
`ad.campaign_group`, each from the coarsest re-cut that has it, never with the totals. Ad groups and
ads of one name are one row; a platform a breakdown doesn't cover is left out with a
`not_by_dimension` warning naming it (`platform`); paired rates pair on the re-cut. Reports offer
them as breakdowns: Ad group, Ad, Ad format, Landing page, Device, Keyword, Match type, Search term
and Campaign group.
