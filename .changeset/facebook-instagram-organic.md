---
"@backcast/db": minor
"@backcast/warehouse": minor
"@backcast/semantic": minor
"@backcast/core": minor
"@backcast/connector-meta-ads": minor
"@backcast/connector-facebook-pages": minor
"@backcast/web": minor
"@backcast/worker": minor
"@backcast/docs": patch
---

New Facebook Pages connector, in beta (ADR 0046): a Page's organic views, video views, reactions,
Meta's post engagements, follows, unfollows, follower count and reach by day, signed in through the
same Meta app as Meta Ads. New metrics **Social views**, **Platform's own engagements** and
**Social reach**, which is stored at the platform's own periods (a day, or the 7 or 28 days ending
on a day) and never added up. **Social engagements** now counts saves where a platform reports them,
and only rows reporting likes, comments and shares. Every Meta sign-in asks for the Page and
Instagram permissions beside ads_read; an existing Meta Ads login keeps working.

Upgrade: none.
