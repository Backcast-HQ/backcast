-- Logins made through a HubSpot app keep their own copy of it, so only the apps go.
delete from platform_apps where kind = 'hubspot';
alter table platform_apps drop constraint platform_apps_kind_check;
alter table platform_apps
  add constraint platform_apps_kind_check
  check (kind in ('google', 'meta', 'shopify', 'tiktok', 'linkedin', 'google-ads'));

drop table wh.crm_pipelines;
drop table wh.crm_deals;
drop table wh.crm_contact_daily;
