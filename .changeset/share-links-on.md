---
"@backcast/web": minor
---

Share links are on for everyone (ADR 0020). The `BACKCAST_SHARE_LINKS` flag is gone, so every brand
has a **Sharing** tab and a **Share** button on its Report and Overview, and links open their
read-only page. A server that still sets the variable can drop it; it's ignored.
