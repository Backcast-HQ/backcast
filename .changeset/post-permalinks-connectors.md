---
"@backcast/connector-instagram": minor
"@backcast/connector-tiktok": minor
"@backcast/warehouse": minor
---

Instagram and organic TikTok read the address each platform gives for a post (ADR 0054): the media's
`permalink` on Instagram and the video's `share_url` on TikTok, landed in `wh.social_posts.permalink`.
Only an `https://` address of at most 2,048 characters is kept; anything else is stored as null. A
row that carries none leaves a stored address alone.

Upgrade: none. Recent posts get their permalink on the next sync (Instagram's 60-day re-read,
TikTok's weekly whole listing); older ones stay null.
