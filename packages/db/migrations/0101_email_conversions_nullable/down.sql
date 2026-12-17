-- Rows without conversions (HubSpot's emails) can't be kept once the columns are required again:
-- they go, and land again on a sync once the columns allow null.
delete from wh.email_campaign_daily where conversions is null;
delete from wh.email_flow_daily where conversions is null;

alter table wh.email_campaign_daily
  drop constraint email_campaign_daily_conversions_known,
  alter column conversion_metric_id set not null,
  alter column conversions set not null,
  alter column conversion_value set not null;

alter table wh.email_flow_daily
  drop constraint email_flow_daily_conversions_known,
  alter column conversion_metric_id set not null,
  alter column conversions set not null,
  alter column conversion_value set not null;
