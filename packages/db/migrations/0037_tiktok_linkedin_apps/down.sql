-- Logins made through a TikTok or LinkedIn app keep their own copy of what they need, so only the
-- apps go.
delete from platform_apps where kind in ('tiktok', 'linkedin');
alter table platform_apps drop constraint platform_apps_kind_check;
alter table platform_apps
  add constraint platform_apps_kind_check check (kind in ('google', 'meta', 'shopify', 'google-ads'));
