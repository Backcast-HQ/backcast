-- Back to 0090: every custom metric reads one source. Custom metrics across sources, and targets
-- on them, can't be held by the old column and check, so they go, with their change logs and the
-- targets' values. Both tables force row level security: each delete lifts the force for its one
-- statement, as 0089's down does, or a migrator without BYPASSRLS would delete nothing.
alter table targets no force row level security;
delete from targets where metric_key ~ '^metric\.[a-z][a-z0-9_]{0,62}$';
alter table targets force row level security;
alter table targets drop constraint targets_metric_key_check;
alter table targets add constraint targets_metric_key_check check (
  metric_key ~ '^[a-z][a-z0-9_]{0,63}(@[a-z][a-z0-9-]{0,62}[a-z0-9])?$'
  or metric_key ~ '^custom\.[^@[:space:]]{1,64}@[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  or metric_key ~ '^blend\.[a-z][a-z0-9_]{0,62}$'
  or metric_key ~ '^metric\.[a-z][a-z0-9_]{0,62}@([a-z][a-z0-9-]{0,62}[a-z0-9]|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$'
  or metric_key ~ '^field\.[a-z0-9_][a-z0-9_.]{0,63}@[a-z][a-z0-9-]{0,62}[a-z0-9]$'
);

alter table custom_metrics no force row level security;
delete from custom_metrics where source is null;
alter table custom_metrics force row level security;
alter table custom_metrics alter column source set not null;
