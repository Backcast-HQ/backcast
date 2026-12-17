-- Back to 0092: the blend tables (0079, with 0088's unit), empty, and a target's key may be a
-- blend's again. The custom metrics the up copied from blends stay custom metrics, and what was
-- rewritten to read them keeps reading them.
create table blends (
  workspace_id uuid not null references workspaces (id) on delete cascade,
  id uuid not null unique,
  brand_id uuid,
  key text not null check (key ~ '^[a-z][a-z0-9_]{0,62}$'),
  label text not null check (length(label) between 1 and 100 and label = btrim(label)),
  direction text not null check (direction in ('up', 'down', 'neutral')),
  definition jsonb not null check (jsonb_typeof(definition) = 'object'),
  template_key text check (template_key is null or template_key ~ '^[a-z0-9][a-z0-9-]{0,62}$'),
  archived_at timestamptz,
  created_by uuid,
  updated_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unit text check (unit in ('count', 'currency', 'percent', 'ratio', 'seconds')),
  primary key (workspace_id, id),
  unique nulls not distinct (workspace_id, brand_id, key),
  constraint blends_calculated_unit
    check (definition ->> 'kind' <> 'calculated' or unit is not null),
  foreign key (workspace_id, brand_id) references brands (workspace_id, id) on delete cascade,
  foreign key (workspace_id, created_by) references memberships (workspace_id, user_id)
    on delete set null (created_by),
  foreign key (workspace_id, updated_by) references memberships (workspace_id, user_id)
    on delete set null (updated_by)
);

create table blend_changes (
  workspace_id uuid not null references workspaces (id) on delete cascade,
  id uuid not null unique,
  blend_id uuid not null,
  action text not null check (action in ('created', 'edited', 'archived', 'restored')),
  detail jsonb not null check (jsonb_typeof(detail) = 'object' and detail ->> 'action' = action),
  changed_by uuid,
  changed_at timestamptz not null default now(),
  primary key (workspace_id, id),
  foreign key (workspace_id, blend_id) references blends (workspace_id, id) on delete cascade,
  foreign key (workspace_id, changed_by) references memberships (workspace_id, user_id)
    on delete set null (changed_by)
);

create index blend_changes_blend on blend_changes (workspace_id, blend_id, changed_at desc);

alter table blends enable row level security;
alter table blends force row level security;
create policy workspace_isolation on blends
  using (workspace_id = app_workspace_id())
  with check (workspace_id = app_workspace_id());
create policy system_all on blends to backcast_system using (true) with check (true);

alter table blend_changes enable row level security;
alter table blend_changes force row level security;
create policy workspace_isolation on blend_changes
  using (workspace_id = app_workspace_id())
  with check (workspace_id = app_workspace_id());
create policy system_all on blend_changes to backcast_system using (true) with check (true);

grant select, insert, update, delete on blends, blend_changes to backcast_app;
grant select on blends to backcast_system;

alter table targets drop constraint targets_metric_key_check;
alter table targets add constraint targets_metric_key_check check (
  metric_key ~ '^[a-z][a-z0-9_]{0,63}(@[a-z][a-z0-9-]{0,62}[a-z0-9])?$'
  or metric_key ~ '^custom\.[^@[:space:]]{1,64}@[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  or metric_key ~ '^blend\.[a-z][a-z0-9_]{0,62}$'
  or metric_key ~ '^metric\.[a-z][a-z0-9_]{0,62}(@([a-z][a-z0-9-]{0,62}[a-z0-9]|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}))?$'
  or metric_key ~ '^field\.[a-z0-9_][a-z0-9_.]{0,63}@[a-z][a-z0-9-]{0,62}[a-z0-9]$'
);
