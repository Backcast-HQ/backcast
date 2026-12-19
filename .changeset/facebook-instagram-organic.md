---
"@backcast/db": minor
"@backcast/warehouse": minor
"@backcast/semantic": minor
"@backcast/core": minor
"@backcast/connector-meta-ads": minor
"@backcast/connector-facebook-pages": minor
"@backcast/connector-instagram": minor
"@backcast/web": minor
"@backcast/worker": minor
"@backcast/docs": patch
---

New Facebook Pages and Instagram connectors, in beta (ADR 0046), signed in through the same Meta app
as Meta Ads: a Page's organic views, video views, reactions, Meta's post engagements, follows,
unfollows, follower count and reach by day, and an Instagram professional account's views, likes,
comments, shares, saves, total interactions, follows, unfollows, follower count and reach. Choosing
a Page after signing in offers its linked Instagram account in the same step; each stays its own
connection and source. New metrics **Social views**, **Social saves**, **Platform's own
engagements**, **Social engagement rate (views)** and **Social reach**, which is stored at the
platform's own periods (a day, 7 or 28 days, a week or a month) and never added up. **Social
engagements** now counts saves where a platform reports them, and only rows reporting likes,
comments and shares. Every Meta sign-in asks for the Page and
Instagram permissions beside ads_read; an existing Meta Ads login keeps working.

Upgrade: none.
