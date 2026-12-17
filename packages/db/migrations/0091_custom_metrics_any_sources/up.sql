-- Custom metrics over any sources (ADR 0045, Decision 1): a team's custom metric may read several
-- sources. One that does has no source and is asked for as `metric.<key>`; one that reads one
-- source keeps it and is asked for as `metric.<key>@<source>`, as before. The semantic layer works
-- out which when a custom metric is saved.
alter table custom_metrics alter column source drop not null;

-- A target's metric may be a custom metric across sources too.
alter table targets drop constraint targets_metric_key_check;
alter table targets add constraint targets_metric_key_check check (
  metric_key ~ '^[a-z][a-z0-9_]{0,63}(@[a-z][a-z0-9-]{0,62}[a-z0-9])?$'
  or metric_key ~ '^custom\.[^@[:space:]]{1,64}@[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  or metric_key ~ '^blend\.[a-z][a-z0-9_]{0,62}$'
  or metric_key ~ '^metric\.[a-z][a-z0-9_]{0,62}(@([a-z][a-z0-9-]{0,62}[a-z0-9]|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}))?$'
  or metric_key ~ '^field\.[a-z0-9_][a-z0-9_.]{0,63}@[a-z][a-z0-9-]{0,62}[a-z0-9]$'
);
