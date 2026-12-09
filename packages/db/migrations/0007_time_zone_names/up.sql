-- One definition of a time zone column's check: the name must be one of the tz database names this
-- server knows ('GMT', 'Etc/GMT+5', 'Asia/Kolkata'), spelled exactly. Legacy aliases ('US/Eastern',
-- 'EST5EDT', 'Asia/Calcutta') pass only where the server's tzdata has them: Debian's postgres image
-- doesn't, so connectors and forms store canonical Area/Location names. Refused: abbreviations ('CST') and POSIX strings ('UTC+5'), which Postgres reads
-- as fixed offsets that ignore daylight saving time; offsets ('-05:00'); and the tz database's own
-- fixed-offset names that read like US zones (EST, MST, HST) plus its non-zones (Factory,
-- posixrules). A deliberate fixed offset stays possible as Etc/GMT+5.
--
-- The list is baked into an immutable function when this migration runs, so the check is cheap
-- per row and safe to dump and restore. It reflects this server's tz database: when Postgres or
-- the image's tzdata adds a zone, a new migration recreates the function the same way (the
-- time-zones test fails until it does, as it checks every listed name passes).
do $$
begin
  execute format(
    'create function public.is_time_zone_name(tz text) returns boolean '
    'language sql immutable parallel safe return tz = any(%L::text[])',
    (select array_agg(name order by name) from pg_timezone_names
      where name not in ('EST', 'MST', 'HST', 'Factory', 'posixrules'))
  );
end;
$$;

-- New checks are NOT VALID: they hold for every write from now on, and a row saved before (an old
-- zone a client picked) never blocks the upgrade. Rows are fixed when someone next edits them.
alter table workspaces add constraint workspaces_default_time_zone_check
  check (public.is_time_zone_name(default_time_zone)) not valid;
alter table clients add constraint clients_reporting_time_zone_check
  check (public.is_time_zone_name(reporting_time_zone)) not valid;

alter table connections drop constraint connections_account_time_zone_check;
alter table connections add constraint connections_account_time_zone_check
  check (public.is_time_zone_name(account_time_zone)) not valid;

alter table wh.ad_campaign_daily drop constraint ad_campaign_daily_source_tz_check;
alter table wh.ad_campaign_daily add constraint ad_campaign_daily_source_tz_check
  check (public.is_time_zone_name(source_tz)) not valid;
alter table wh.ad_conversion_action_daily drop constraint ad_conversion_action_daily_source_tz_check;
alter table wh.ad_conversion_action_daily add constraint ad_conversion_action_daily_source_tz_check
  check (public.is_time_zone_name(source_tz)) not valid;
