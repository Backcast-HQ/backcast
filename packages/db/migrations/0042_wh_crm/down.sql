-- Logins made through a HubSpot app keep their own copy of it, so only the apps go.
delete from platform_apps where kind = 'hubspot';
alter table platform_apps drop constraint platform_apps_kind_check;
alter table platform_apps
  add constraint platform_apps_kind_check
  check (kind in ('google', 'meta', 'shopify', 'tiktok', 'linkedin', 'google-ads'));

-- HubSpot's email rows can't keep a null conversion: they go before the columns are required.
delete from wh.email_campaign_daily where conversions is null;
alter table wh.email_campaign_daily
  drop constraint email_campaign_daily_conversions_together,
  alter column conversion_metric_id set not null,
  alter column conversions set not null,
  alter column conversion_value set not null;

drop table wh.crm_pipelines;
drop table wh.crm_deals;
drop table wh.crm_contact_daily;
