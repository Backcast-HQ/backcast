-- Klaviyo OAuth apps become workspace apps: an agency makes one app in Klaviyo, and each brand's
-- Klaviyo account installs it when someone signs in, so one app connects every account. Its client
-- ID is public and its secret sealed, as for the other platforms.
alter table platform_apps drop constraint platform_apps_kind_check;
alter table platform_apps
  add constraint platform_apps_kind_check
  check (kind in ('google', 'meta', 'shopify', 'tiktok', 'linkedin', 'hubspot', 'google-ads', 'klaviyo'));
