-- Moving existing reports and targets to sources (ADR 0042, step 9). Backcast never adds sources
-- together on its own, so a one-off job rewrites each brand's saved metrics to the one source they
-- read, and offers a blend where they read several. Every change it makes is recorded as made by
-- Backcast, never by a person:
--
-- - a report's history entry it writes is `by_backcast`, with no member;
-- - a target gains a change log, `target_changes`, whose entries are a member's or Backcast's;
-- - an offer the job makes says which old metric it replaces and what that metric's value was;
-- - `source_migrations` records each brand the job has finished, so it runs once per brand.

alter table report_versions add column by_backcast boolean not null default false;
alter table report_versions add constraint report_versions_by_backcast
  check (not by_backcast or saved_by is null);

create table target_changes (
  workspace_id uuid not null references workspaces (id) on delete cascade,
  id uuid not null unique,
  target_id uuid not null,
  -- A TargetChangeDetail from @backcast/core, naming its own action.
  action text not null check (action in ('source', 'blend', 'waiting', 'effort')),
  detail jsonb not null check (jsonb_typeof(detail) = 'object' and detail ->> 'action' = action),
  changed_by uuid,
  by_backcast boolean not null default false,
  changed_at timestamptz not null default now(),
  primary key (workspace_id, id),
  constraint target_changes_by_backcast check (not by_backcast or changed_by is null),
  foreign key (workspace_id, target_id) references targets (workspace_id, id) on delete cascade,
  foreign key (workspace_id, changed_by) references memberships (workspace_id, user_id)
    on delete set null (changed_by)
);
create index target_changes_target on target_changes (workspace_id, target_id, changed_at desc);

-- Set on an offer the migration built from an old metric: which metric, under which revenue scope,
-- it replaces, and that metric's value over the days the job read, as Backcast used to add it up.
alter table blend_offers
  add column replaces jsonb check (replaces is null or jsonb_typeof(replaces) = 'object'),
  add column previous jsonb check (previous is null or jsonb_typeof(previous) = 'object');

create table source_migrations (
  workspace_id uuid not null references workspaces (id) on delete cascade,
  brand_id uuid not null,
  migrated_at timestamptz not null default now(),
  -- A SourceMigrationSummary from @backcast/core: what the job changed and offered.
  summary jsonb not null check (jsonb_typeof(summary) = 'object'),
  primary key (workspace_id, brand_id),
  foreign key (workspace_id, brand_id) references brands (workspace_id, id) on delete cascade
);

alter table target_changes enable row level security;
alter table target_changes force row level security;
create policy workspace_isolation on target_changes
  using (workspace_id = app_workspace_id())
  with check (workspace_id = app_workspace_id());
create policy system_all on target_changes to backcast_system using (true) with check (true);

alter table source_migrations enable row level security;
alter table source_migrations force row level security;
create policy workspace_isolation on source_migrations
  using (workspace_id = app_workspace_id())
  with check (workspace_id = app_workspace_id());
create policy system_all on source_migrations to backcast_system using (true) with check (true);

-- The job lists the workspaces as the system, then works in each one as the app, under RLS.
grant select, insert, update, delete on target_changes, source_migrations to backcast_app;
