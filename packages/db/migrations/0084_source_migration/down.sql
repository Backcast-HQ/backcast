drop table source_migrations;
alter table blend_offers drop column previous, drop column replaces;
drop table target_changes;
alter table report_versions drop constraint report_versions_by_backcast;
alter table report_versions drop column by_backcast;
