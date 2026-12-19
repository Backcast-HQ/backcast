-- Clicks can be required again only while no row lacks them (ADR 0051). Filling 0 would say
-- nobody clicked, and deleting the rows would drop spend and impressions teams report on, so the
-- down stops instead, naming the table. Remove the click-less connections first (their rows are
-- purged with them), then run it again.
do $$
declare
  t text;
  n bigint;
begin
  foreach t in array array['ad_campaign_daily', 'ad_group_daily', 'ad_daily', 'ad_device_daily',
    'ad_keyword_daily', 'ad_search_term_daily']
  loop
    execute format('select count(*) from wh.%I where clicks is null', t) into n;
    if n > 0 then
      raise exception 'wh.% has % rows with no clicks; remove the connections that wrote them first', t, n;
    end if;
  end loop;
end
$$;

alter table wh.ad_campaign_daily alter column clicks set not null;
alter table wh.ad_group_daily alter column clicks set not null;
alter table wh.ad_daily alter column clicks set not null;
alter table wh.ad_device_daily alter column clicks set not null;
alter table wh.ad_keyword_daily alter column clicks set not null;
alter table wh.ad_search_term_daily alter column clicks set not null;
