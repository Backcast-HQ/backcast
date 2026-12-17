-- Logins made through a Microsoft app keep their own copy of the app's ID, secret and developer
-- token, so only the apps go.
delete from platform_apps where kind = 'microsoft';
alter table platform_apps drop constraint platform_apps_kind_check;
alter table platform_apps
  add constraint platform_apps_kind_check
  check (kind in ('google', 'meta', 'shopify', 'tiktok', 'linkedin', 'hubspot', 'klaviyo'));
