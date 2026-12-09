---
"@backcast/web": minor
"@backcast/docs": minor
"@backcast/db": minor
---

Each workspace adds its own platform apps under **Apps** in the menu: Shopify apps, Meta apps and Google Ads developer tokens, any number of each. One app can serve every brand, or each brand can have its own; when a platform has more than one, **Add a connection** asks which to sign in through. Google Ads signs in with the server's Google client under the developer token picked, so an agency whose brands sit under several manager accounts adds a token for each. Secrets are sealed with the workspace's key and never shown again.

**Breaking for self-hosters:** `BACKCAST_META_APP_ID`, `BACKCAST_META_APP_SECRET`, `BACKCAST_SHOPIFY_CLIENT_ID`, `BACKCAST_SHOPIFY_CLIENT_SECRET` and `BACKCAST_GOOGLE_ADS_DEVELOPER_TOKEN` are no longer read. Add them under **Apps** instead. Logins already made keep working. Each Shopify app's privacy webhooks now go to the address its card shows, `/api/shopify/webhooks/<workspace>/<app>`; `/api/shopify/webhooks` is gone, so update the app's compliance webhooks URL. Only the Google OAuth client stays in the environment. Add each Shopify app to one workspace only: its privacy webhooks now erase only in the workspace whose address Shopify calls. On an install where the old environment app served several workspaces, logins made through it in the other workspaces are no longer erased automatically when a store uninstalls; reconnect those stores through the workspace's own app, or remove them under **Connections** when asked.

Migration `0022_platform_apps` adds `platform_apps`, with row level security. `@backcast/db` adds `addPlatformApp`, `listPlatformApps`, `openPlatformApp` and `removePlatformApp`.
