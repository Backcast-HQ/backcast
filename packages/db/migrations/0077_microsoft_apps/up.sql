-- Microsoft Advertising apps become workspace apps: an app registered with the Microsoft identity
-- platform that people sign in through, as for the other ad platforms. Its client ID is public;
-- its sealed secret holds the client secret and the Microsoft Advertising developer token the Ads
-- API needs on every call.
alter table platform_apps drop constraint platform_apps_kind_check;
alter table platform_apps
  add constraint platform_apps_kind_check
  check (kind in ('google', 'meta', 'shopify', 'tiktok', 'linkedin', 'hubspot', 'klaviyo', 'microsoft'));
