-- Amazon apps become workspace apps: an agency adds its Login with Amazon client, approved for the
-- Amazon Ads API, once, and people sign in to Amazon through it to connect each brand's advertiser
-- profiles. Its client ID is public and its secret sealed, as for the other platforms.
alter table platform_apps drop constraint platform_apps_kind_check;
alter table platform_apps
  add constraint platform_apps_kind_check
  check (kind in ('google', 'meta', 'shopify', 'tiktok', 'linkedin', 'hubspot', 'klaviyo', 'microsoft', 'pinterest', 'snapchat', 'reddit', 'amazon'));
