-- Developer tokens are allowed again, with a nullable client ID. The ones the up deleted don't
-- come back: their sealed secrets went with them.
alter table platform_apps drop constraint platform_apps_kind_check;
alter table platform_apps
  add constraint platform_apps_kind_check
  check (kind in ('google', 'meta', 'shopify', 'tiktok', 'linkedin', 'hubspot', 'google-ads', 'klaviyo'));
alter table platform_apps alter column client_id drop not null;
alter table platform_apps
  add constraint platform_apps_client_id_kind check ((kind = 'google-ads') = (client_id is null));
