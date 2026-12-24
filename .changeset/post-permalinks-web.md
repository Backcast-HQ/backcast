---
"@backcast/web": minor
"@backcast/docs": minor
---

Social posts links Instagram posts (ADR 0054): each one opens the address Meta gave for it, read
from the account's next sync, as Facebook, LinkedIn and YouTube posts already link from their ids.
A stored address opens only when it's on the post's own platform (`instagram.com`, and
`tiktok.com` for TikTok's, once TikTok posts are listed); any other shows no link. The link's
screen reader text now names the post's platform instead of saying Facebook.

Upgrade: none. Instagram posts published before the connector's 60-day re-read stay without a link.
