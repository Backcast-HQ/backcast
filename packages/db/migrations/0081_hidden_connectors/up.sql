-- The connectors a workspace has hidden from its "Add a connection" screens: an agency with no
-- HubSpot brands needn't see HubSpot whenever it adds a connection. A row means hidden; no row
-- means shown, so every connector shows until an owner or admin hides it on the Apps page (the app
-- checks the role). Hiding is about adding only: connections already made with a hidden connector
-- keep syncing and showing everywhere.
--
-- provider is the connector's id as connections.provider has it. It isn't checked against a list:
-- connectors come and go with the code, and a row for one the code no longer has hides nothing.
create table hidden_connectors (
  workspace_id uuid not null references workspaces (id) on delete cascade,
  provider text not null check (provider ~ '^[a-z0-9][a-z0-9-]{0,63}$'),
  hidden_by uuid,
  hidden_at timestamptz not null default now(),
  primary key (workspace_id, provider),
  foreign key (workspace_id, hidden_by) references memberships (workspace_id, user_id)
    on delete set null (hidden_by)
);

alter table hidden_connectors enable row level security;
alter table hidden_connectors force row level security;
create policy workspace_isolation on hidden_connectors
  using (workspace_id = app_workspace_id())
  with check (workspace_id = app_workspace_id());
create policy system_all on hidden_connectors to backcast_system using (true) with check (true);

-- Shown again is the row deleted, so no update.
grant select, insert, delete on hidden_connectors to backcast_app;
grant select on hidden_connectors to backcast_system;
