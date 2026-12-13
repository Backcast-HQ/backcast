---
"@backcast/web": minor
"@backcast/db": minor
"@backcast/connector-klaviyo": minor
---

Klaviyo connects through one app for every account: add a Klaviyo OAuth app under Apps once, and each brand's Klaviyo account installs it when someone signs in with Klaviyo (with PKCE). Its tokens refresh hourly; a private API key still works. Migration 0054 adds the `klaviyo` platform app kind. Signing in again through the same app to the same account updates that login.
