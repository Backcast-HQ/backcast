---
"@backcast/web": minor
"@backcast/docs": patch
---

Sign in with Google, Meta or Shopify to connect an account, when the operator has set the platform's app: `BACKCAST_GOOGLE_CLIENT_ID` and `BACKCAST_GOOGLE_CLIENT_SECRET` (plus `BACKCAST_GOOGLE_ADS_DEVELOPER_TOKEN` for Google Ads), `BACKCAST_META_APP_ID` and `BACKCAST_META_APP_SECRET`, `BACKCAST_SHOPIFY_CLIENT_ID` and `BACKCAST_SHOPIFY_CLIENT_SECRET`. The authorization code flow asks for the narrowest scopes each platform offers (read-only, except Google Ads, which has none), with a signed, single-use `state` bound to the session, workspace and client. The credentials it returns are checked and saved like pasted ones.
