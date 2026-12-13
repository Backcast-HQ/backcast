-- The streams' sync state goes with their tables, so an up again reloads their history.
delete from sync_state s
using connections c
where c.workspace_id = s.workspace_id and c.id = s.connection_id
  and c.provider = 'ga4'
  and s.stream in ('items_daily', 'users_daily', 'users_weekly', 'users_monthly');
drop table wh.web_users_monthly;
drop table wh.web_users_weekly;
drop table wh.web_users_daily;
drop table wh.web_item_daily;
