---
"@backcast/web": minor
---

Share links are on for everyone (ADR 0020). The `BACKCAST_SHARE_LINKS` flag is gone: every brand
has a **Sharing** tab and a **Share** button on its Report and Overview, and links open their
read-only page.

Upgrade: share links are on for every workspace, with no setting to turn them off.
`BACKCAST_SHARE_LINKS` is now ignored, so you can remove it from your `.env`. Any member can make a
link; owners and admins see, copy and revoke every link to a brand, and members only their own.
