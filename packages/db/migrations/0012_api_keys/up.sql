-- API keys for the query API (ADR 0004, ADR 0009). A key is `bck_<key_id>_<secret>`: the key id
-- finds the row before the workspace is known, and only a SHA-256 of the secret is stored. The
-- secret is shown once, when the key is made.
create table api_keys (
  workspace_id uuid not null references workspaces (id) on delete cascade,
  -- Public, unique everywhere: it's looked up before any workspace is set.
  key_id text not null unique check (key_id ~ '^[a-z0-9]{16}$'),
  name text not null check (length(name) between 1 and 200),
  -- Null: every client in the workspace. Otherwise this one client only.
  client_id uuid,
  -- SHA-256 of the secret, hex. The secret has 256 random bits, so a slow hash adds nothing.
  secret_hash text not null check (secret_hash ~ '^[0-9a-f]{64}$'),
  -- Who made it: a member of this workspace. Leaving the workspace keeps the key, unattributed.
  created_by uuid,
  created_at timestamptz not null default now(),
  last_used_at timestamptz,
  revoked_at timestamptz,
  primary key (workspace_id, key_id),
  foreign key (workspace_id, client_id) references clients (workspace_id, id) on delete cascade,
  foreign key (workspace_id, created_by) references memberships (workspace_id, user_id)
    on delete set null (created_by)
);

alter table api_keys enable row level security;
alter table api_keys force row level security;
create policy workspace_isolation on api_keys
  using (workspace_id = app_workspace_id())
  with check (workspace_id = app_workspace_id());

grant select, insert, update, delete on api_keys to backcast_app, backcast_system;
