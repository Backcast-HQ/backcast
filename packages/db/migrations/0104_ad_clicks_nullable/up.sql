-- Clicks may be unknown (ADR 0051): a platform with nothing to click (streaming TV) reports none.
-- Null means the platform doesn't report clicks for that row, never 0; a reported 0 stays 0. The
-- clicks >= 0 checks stay (a null passes them). Postgres applies each change to every partition.
alter table wh.ad_campaign_daily alter column clicks drop not null;
alter table wh.ad_group_daily alter column clicks drop not null;
alter table wh.ad_daily alter column clicks drop not null;
alter table wh.ad_device_daily alter column clicks drop not null;
alter table wh.ad_keyword_daily alter column clicks drop not null;
alter table wh.ad_search_term_daily alter column clicks drop not null;
