-- The re-cuts' sync state goes with their tables, so an up again reloads their history.
delete from sync_state s
using connections c
where c.workspace_id = s.workspace_id and c.id = s.connection_id
  and c.provider = 'ga4'
  and s.stream in ('campaign_daily', 'device_daily', 'landing_page_daily', 'page_daily', 'events_daily');
drop table wh.web_event_daily;
drop table wh.web_page_daily;
drop table wh.web_landing_page_daily;
drop table wh.web_device_daily;
drop table wh.web_campaign_daily;
alter table wh.web_geo_daily
  drop column purchase_revenue,
  drop column purchases,
  drop column checkouts,
  drop column add_to_carts,
  drop column event_count,
  drop column new_users;
alter table wh.web_sessions_daily
  drop column purchase_revenue,
  drop column purchases,
  drop column checkouts,
  drop column add_to_carts,
  drop column event_count,
  drop column new_users;
alter table wh.web_sessions_daily drop column event_value;
