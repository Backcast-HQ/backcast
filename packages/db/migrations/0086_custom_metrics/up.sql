-- Custom metrics (ADR 0044, Decision 9, Stack B step 1): a team's own metric, built from any
-- metric by filtering and calculating, to any depth. Nothing reads these tables yet; the semantic
-- layer and the API do from the next step, behind BACKCAST_CUSTOM_METRICS.
--
-- A custom metric reads one source, and is asked for as `metric.<key>@<source>`. One that reads
-- more than one source is a blend (ADR 0042) and is saved in `blends`. Its definition's shape is
-- checked by the Zod schema in @backcast/core, and what it reads (other metrics, units, loops) by
-- the semantic layer, before it's written; the database only checks that it's an object. A row
-- with no brand is a workspace template, which brands copy, as blends' templates are.
create table custom_metrics (
  workspace_id uuid not null references workspaces (id) on delete cascade,
  id uuid not null unique,
  brand_id uuid,
  -- Asked for as `metric.<key>@<source>`: the same grammar as a blend's key.
  key text not null check (key ~ '^[a-z][a-z0-9_]{0,62}$'),
  -- The one source it reads: a provider, or a sheet's or file's connection id. It never changes.
  source text not null check (
    source ~ '^([a-z][a-z0-9-]{0,62}[a-z0-9]|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$'
  ),
  label text not null check (length(label) between 1 and 100 and label = btrim(label)),
  unit text not null check (unit in ('count', 'currency', 'percent', 'ratio', 'seconds')),
  direction text not null check (direction in ('up', 'down', 'neutral')),
  definition jsonb not null check (jsonb_typeof(definition) = 'object'),
  -- Archived metrics leave the pickers, and whatever reads them keeps working.
  archived_at timestamptz,
  created_by uuid,
  updated_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (workspace_id, id),
  -- One custom metric per key per brand, and one template per key per workspace, whatever source.
  unique nulls not distinct (workspace_id, brand_id, key),
  foreign key (workspace_id, brand_id) references brands (workspace_id, id) on delete cascade,
  foreign key (workspace_id, created_by) references memberships (workspace_id, user_id)
    on delete set null (created_by),
  foreign key (workspace_id, updated_by) references memberships (workspace_id, user_id)
    on delete set null (updated_by)
);

-- A custom metric's change log: who, when, and what changed. A custom metric applies its current
-- definition to every date, so the log is the only record of what it used to be.
create table custom_metric_changes (
  workspace_id uuid not null references workspaces (id) on delete cascade,
  id uuid not null unique,
  custom_metric_id uuid not null,
  action text not null check (action in ('created', 'edited', 'archived', 'restored')),
  -- A CustomMetricChangeDetail from @backcast/core, whose action matches the column.
  detail jsonb not null check (jsonb_typeof(detail) = 'object' and detail ->> 'action' = action),
  changed_by uuid,
  changed_at timestamptz not null default now(),
  primary key (workspace_id, id),
  foreign key (workspace_id, custom_metric_id) references custom_metrics (workspace_id, id)
    on delete cascade,
  foreign key (workspace_id, changed_by) references memberships (workspace_id, user_id)
    on delete set null (changed_by)
);

create index custom_metric_changes_metric
  on custom_metric_changes (workspace_id, custom_metric_id, changed_at desc);

alter table custom_metrics enable row level security;
alter table custom_metrics force row level security;
create policy workspace_isolation on custom_metrics
  using (workspace_id = app_workspace_id())
  with check (workspace_id = app_workspace_id());
create policy system_all on custom_metrics to backcast_system using (true) with check (true);

alter table custom_metric_changes enable row level security;
alter table custom_metric_changes force row level security;
create policy workspace_isolation on custom_metric_changes
  using (workspace_id = app_workspace_id())
  with check (workspace_id = app_workspace_id());
create policy system_all on custom_metric_changes to backcast_system using (true) with check (true);

grant select, insert, update, delete on custom_metrics, custom_metric_changes to backcast_app;
grant select on custom_metrics to backcast_system;
