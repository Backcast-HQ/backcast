-- Back to 0083's keys. Targets on a custom metric or a picked field can only have been made with
-- ADR 0044's flags on, and the old check can't hold them, so they go, with their values. targets
-- forces row level security: the delete lifts the force for its one statement, as 0083's down
-- does, or a migrator without BYPASSRLS would delete nothing and the check would fail.
alter table targets no force row level security;
delete from targets where metric_key ~ '^(metric|field)\.';
alter table targets force row level security;
alter table targets drop constraint targets_metric_key_check;
alter table targets add constraint targets_metric_key_check check (
  metric_key ~ '^[a-z][a-z0-9_]{0,63}(@[a-z][a-z0-9-]{0,62}[a-z0-9])?$'
  or metric_key ~ '^custom\.[^@[:space:]]{1,64}@[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  or metric_key ~ '^blend\.[a-z][a-z0-9_]{0,62}$'
);
