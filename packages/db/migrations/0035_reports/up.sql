-- Saved reports (ADR 0019): a brand's tabs of modules, kept as a definition the Zod schemas in
-- @backcast/reporting check before it's written. The database checks only that it's an object, so a
-- change to the format never needs a migration.
create table reports (
  workspace_id uuid not null references workspaces (id) on delete cascade,
  id uuid not null unique,
  brand_id uuid not null,
  name text not null check (length(name) between 1 and 120 and name = btrim(name)),
  definition jsonb not null check (jsonb_typeof(definition) = 'object'),
  -- The starter it began from, for the record only: a starter changing later changes nothing here.
  template_key text check (template_key is null or template_key ~ '^[a-z0-9][a-z0-9-]{0,62}$'),
  created_by uuid,
  updated_by uuid,
  created_at timestamptz not null default now(),
  -- The builder's conflict check: a save names the updated_at it loaded.
  updated_at timestamptz not null default now(),
  primary key (workspace_id, id),
  foreign key (workspace_id, brand_id) references brands (workspace_id, id) on delete cascade,
  foreign key (workspace_id, created_by) references memberships (workspace_id, user_id)
    on delete set null (created_by),
  foreign key (workspace_id, updated_by) references memberships (workspace_id, user_id)
    on delete set null (updated_by)
);

create index reports_brand on reports (workspace_id, brand_id, updated_at desc);

alter table reports enable row level security;
alter table reports force row level security;
create policy workspace_isolation on reports
  using (workspace_id = app_workspace_id())
  with check (workspace_id = app_workspace_id());
create policy system_all on reports to backcast_system using (true) with check (true);

grant select, insert, update, delete on reports to backcast_app;
-- A shared view (ADR 0020) reads one report for someone outside the workspace.
grant select on reports to backcast_system;
