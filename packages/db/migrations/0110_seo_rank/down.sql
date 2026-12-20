-- Drops the SEO rank and domain tables (ADR 0022, 0036) with what they hold, and the competitors
-- saved on brands. A re-sync reads the history the connector's backfill reaches again.
alter table brands drop column seo_competitors;
drop table wh.seo_backlinks_monthly;
drop table wh.seo_domain_monthly;
drop table wh.rank_keyword_daily;
drop table wh.rank_keywords;
