-- The old checks come back NOT VALID: rows saved since (a 'GMT' zone) mustn't block a rollback.
alter table wh.ad_conversion_action_daily drop constraint ad_conversion_action_daily_source_tz_check;
alter table wh.ad_conversion_action_daily add constraint ad_conversion_action_daily_source_tz_check
  check (source_tz ~ '^[A-Z][A-Za-z_]*(/[A-Z0-9][A-Za-z0-9_+-]*)+$' or source_tz = 'UTC') not valid;
alter table wh.ad_campaign_daily drop constraint ad_campaign_daily_source_tz_check;
alter table wh.ad_campaign_daily add constraint ad_campaign_daily_source_tz_check
  check (source_tz ~ '^[A-Z][A-Za-z_]*(/[A-Z0-9][A-Za-z0-9_+-]*)+$' or source_tz = 'UTC') not valid;

alter table connections drop constraint connections_account_time_zone_check;
alter table connections add constraint connections_account_time_zone_check
  check (account_time_zone ~ '^[A-Z][A-Za-z_]*(/[A-Z0-9][A-Za-z0-9_+-]*)+$'
    or account_time_zone = 'UTC') not valid;

alter table clients drop constraint clients_reporting_time_zone_check;
alter table workspaces drop constraint workspaces_default_time_zone_check;
drop function public.is_time_zone_name(text);
