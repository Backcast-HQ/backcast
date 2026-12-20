---
"@backcast/web": minor
"@backcast/docs": patch
---

Connect organic TikTok and Pinterest, in beta (ADR 0050).

- **TikTok**: the brand's account holder signs in through the workspace's TikTok app, once its TikTok Accounts permission is on and its account holder redirect URL (`/api/connect/callback/tiktok-account/`, ending in a slash) is allowed; or paste the app's ID and secret with a refresh token. The login lists the one account it was granted for. The TikTok row on Integrations shows the second redirect URL, and says TikTok needs the TikTok Accounts permission until a TikTok login works.
- **Pinterest**: sign in through the same Pinterest app and permissions as Pinterest Ads, or paste a refresh token. The login offers its own business profile and the owner of each ad account it can read, once each.

Upgrade: none. A self-hosted Backcast must be reachable at an https address without a port for TikTok's account holder sign-in.
