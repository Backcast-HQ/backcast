---
"@backcast/web": minor
"@backcast/db": minor
"@backcast/docs": patch
---

The Social posts page lists LinkedIn company pages (ADR 0052). Their posts link to LinkedIn, show LinkedIn's formats (document, poll, repost), can be put in a category by hand like any other post, and the activity timeline can draw impressions. When the grant lacks `r_organization_social`, the page names it and asks for a fresh LinkedIn sign-in instead of a Meta one.

Upgrade: none.
