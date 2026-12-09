-- Per-workspace data keys for envelope encryption of connector credentials and AI provider keys.
-- Each data key is stored wrapped by the master key (never in the clear). A new version is added
-- when a workspace's data key is rotated; ciphertexts record the version they were sealed with.

create table workspace_keys (
  workspace_id uuid not null references workspaces (id) on delete cascade,
  version integer not null check (version >= 1),
  master_key_id text not null,
  wrapped_key text not null,
  created_at timestamptz not null default now(),
  primary key (workspace_id, version)
);

alter table workspace_keys enable row level security;
alter table workspace_keys force row level security;
create policy workspace_isolation on workspace_keys
  using (workspace_id = app_workspace_id())
  with check (workspace_id = app_workspace_id());

-- The app can create keys and read them, never change or delete one: a lost key loses the data.
grant select, insert on workspace_keys to backcast_app;
grant select, insert, update, delete on workspace_keys to backcast_system;
