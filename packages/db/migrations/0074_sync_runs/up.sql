-- One row per run of a connection's sync job (sync.connection: a scheduled sync, "Sync now" or a
-- backfill), so a host can read each workspace's sync minutes without reading pg-boss's own
-- tables, whose layout core doesn't promise and which keep finished jobs only briefly. The worker
-- writes the row when a run starts and finishes it when the run ends; a retry is a run of its own.
-- A run whose worker stopped without finishing it stays 'running', and syncJobs reports it as
-- failed once its job's expiry has passed. The daily sweep deletes runs 35 days after they end.
--
-- connection_id isn't a foreign key: a removed connection's runs are kept until the sweep, so its
-- last days still count. They go with their workspace.
create table sync_runs (
  workspace_id uuid not null references workspaces (id) on delete cascade,
  id uuid primary key default gen_random_uuid(),
  connection_id uuid not null,
  state text not null default 'running' check (state in ('running', 'succeeded', 'failed')),
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  -- A run has a finish time once it's no longer running, and never before it started.
  constraint sync_runs_finished check ((state = 'running') = (finished_at is null)),
  constraint sync_runs_order check (finished_at >= started_at)
);
-- syncJobs reads runs by when they ended, in a workspace or every one, plus the ones not yet
-- finished; the sweep reads the same two.
create index sync_runs_workspace on sync_runs (workspace_id, finished_at);
create index sync_runs_finished_at on sync_runs (finished_at);
create index sync_runs_unfinished on sync_runs (started_at) where finished_at is null;

alter table sync_runs enable row level security;
alter table sync_runs force row level security;
create policy workspace_isolation on sync_runs
  using (workspace_id = app_workspace_id())
  with check (workspace_id = app_workspace_id());
create policy system_all on sync_runs to backcast_system using (true) with check (true);

-- The worker records runs inside the workspace, as the app; only the system sweep deletes them.
grant select, insert, update on sync_runs to backcast_app;
grant select, insert, update, delete on sync_runs to backcast_system;
