-- Logins made through an AdRoll app keep their own copy of the app's ID and secret, so only the
-- apps go.
delete from platform_apps where kind = 'adroll';
alter table platform_apps drop constraint platform_apps_kind_check;
alter table platform_apps
  add constraint platform_apps_kind_check
  check (kind in ('google', 'meta', 'shopify', 'tiktok', 'linkedin', 'hubspot', 'klaviyo', 'microsoft', 'pinterest', 'snapchat', 'reddit', 'amazon', 'criteo'));
