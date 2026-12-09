-- Google OAuth clients become workspace apps, like Meta and Shopify apps: any number per workspace,
-- each with its client ID public and its secret sealed. Any Google connection (Google Ads, GA4,
-- Search Console) signs in through one of them; Google Ads also takes one of the developer tokens.
-- The server's own Google client, set in the environment, stays for signing in to Backcast.
alter table platform_apps drop constraint platform_apps_kind_check;
alter table platform_apps
  add constraint platform_apps_kind_check check (kind in ('google', 'meta', 'shopify', 'google-ads'));
