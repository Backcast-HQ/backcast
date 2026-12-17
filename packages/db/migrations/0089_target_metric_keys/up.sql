-- Targets on a team's custom metric or a picked field (ADR 0044): a target's metric may be a
-- custom metric (`metric.<key>@<source>`, Decision 9) or a picked metric (`field.<id>@<source>`,
-- Decision 8), beside what 0083 allows: a catalog key, a sourced key, a sheet's column on its
-- connection and a blend. The app checks the key is the brand's before it's written; the database
-- only checks its shape. One migration for both stacks of ADR 0044, so the check changes once.
alter table targets drop constraint targets_metric_key_check;
alter table targets add constraint targets_metric_key_check check (
  metric_key ~ '^[a-z][a-z0-9_]{0,63}(@[a-z][a-z0-9-]{0,62}[a-z0-9])?$'
  or metric_key ~ '^custom\.[^@[:space:]]{1,64}@[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  or metric_key ~ '^blend\.[a-z][a-z0-9_]{0,62}$'
  or metric_key ~ '^metric\.[a-z][a-z0-9_]{0,62}@([a-z][a-z0-9-]{0,62}[a-z0-9]|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$'
  or metric_key ~ '^field\.[a-z0-9_][a-z0-9_.]{0,63}@[a-z][a-z0-9-]{0,62}[a-z0-9]$'
);
