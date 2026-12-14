-- Google retired Google Ads developer tokens on 2026-09-09: the API ignores the header, and access
-- belongs to the Google Cloud project that owns the OAuth client, at that project's access level.
-- Tokens added before then (kind 'google-ads', the only apps without a client ID) were kept only
-- to be removed. They go now, sealed secret and all, and no app can be added without a client ID.
delete from platform_apps where kind = 'google-ads';
alter table platform_apps drop constraint platform_apps_client_id_kind;
alter table platform_apps alter column client_id set not null;
alter table platform_apps drop constraint platform_apps_kind_check;
alter table platform_apps
  add constraint platform_apps_kind_check
  check (kind in ('google', 'meta', 'shopify', 'tiktok', 'linkedin', 'hubspot', 'klaviyo'));
