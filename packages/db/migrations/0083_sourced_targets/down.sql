-- Back to catalog keys only. Targets on a source or a blend can only have been made with
-- BACKCAST_SOURCED_METRICS on, and the old check can't hold them, so they go, with their values.
-- targets forces row level security: the delete lifts the force for its one statement, as 0082's
-- backfill does, or a migrator without BYPASSRLS would delete nothing and the check would fail.
alter table targets no force row level security;
delete from targets where metric_key !~ '^[a-z][a-z0-9_]{0,63}$';
alter table targets force row level security;
alter table targets drop constraint targets_metric_key_check;
alter table targets add constraint targets_metric_key_check
  check (metric_key ~ '^[a-z][a-z0-9_]{0,63}$');
