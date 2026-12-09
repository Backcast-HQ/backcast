-- One row per authenticated API query (ADR 0004): which key asked, for which client, which fields,
-- how it went and how long it took. Never the values asked for or answered. Swept after 30 days.
create table query_logs (
  workspace_id uuid not null references workspaces (id) on delete cascade,
  id uuid not null,
  key_id text not null,
  -- The client named, when the request named one that parsed. Not a foreign key: a log outlives
  -- nothing, but it shouldn't stop a client being deleted either.
  client_id uuid,
  -- The HTTP status answered, and the error code when it failed.
  status smallint not null check (status between 100 and 599),
  error_code text check (error_code ~ '^[a-z_]{1,40}$'),
  -- Field names only: the catalog metric keys asked for, and the optional fields set.
  metrics text[] not null default '{}',
  options text[] not null default '{}',
  granularity text check (granularity in ('day', 'week', 'month', 'total')),
  days integer check (days > 0),
  row_count integer check (row_count >= 0),
  duration_ms integer not null check (duration_ms >= 0),
  created_at timestamptz not null default now(),
  primary key (workspace_id, id),
  -- Keys are revoked, never deleted; a key goes only with its client or workspace, and its log
  -- with it.
  foreign key (workspace_id, key_id) references api_keys (workspace_id, key_id) on delete cascade
);
create index query_logs_created on query_logs (created_at);
create index query_logs_key on query_logs (workspace_id, key_id, created_at);

alter table query_logs enable row level security;
alter table query_logs force row level security;
create policy workspace_isolation on query_logs
  using (workspace_id = app_workspace_id())
  with check (workspace_id = app_workspace_id());

-- The app reads and appends; only the system sweep deletes, so no app path can erase a log.
grant select, insert on query_logs to backcast_app;
grant select, delete on query_logs to backcast_system;
