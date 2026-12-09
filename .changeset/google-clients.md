---
"@backcast/web": minor
"@backcast/db": minor
"@backcast/docs": patch
---

Google OAuth clients are workspace apps now, like Meta and Shopify apps: add any number under **Apps**, and connect Google Ads, GA4 and Search Console through any of them. Connecting Google Ads asks for a client and a developer token separately, any client with any token. The server's own Google client (`BACKCAST_GOOGLE_CLIENT_ID`) is still used for signing in to Backcast and is offered for connecting after the workspace's own clients, so nothing changes for installs that set it. Migration `0025_google_clients` allows the new kind.
