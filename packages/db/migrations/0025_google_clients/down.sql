-- Logins made through a Google client keep their own copy of it, so only the apps go.
delete from platform_apps where kind = 'google';
alter table platform_apps drop constraint platform_apps_kind_check;
alter table platform_apps
  add constraint platform_apps_kind_check check (kind in ('meta', 'shopify', 'google-ads'));
