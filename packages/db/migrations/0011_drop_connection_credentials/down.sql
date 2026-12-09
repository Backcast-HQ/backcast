-- Puts back connection_credentials as migration 0004 made it, empty.
create table connection_credentials (
  workspace_id uuid not null,
  connection_id uuid not null,
  -- Vault ciphertext: tv1.<key version>.<sealed>. Never logged or sent to the browser.
  sealed text not null check (sealed ~ '^tv1\.[1-9][0-9]*\..+$'),
  -- When the access token expires, or null if it doesn't (an API key).
  expires_at timestamptz,
  updated_at timestamptz not null default now(),
  primary key (workspace_id, connection_id),
  foreign key (workspace_id, connection_id)
    references connections (workspace_id, id) on delete cascade
);

alter table connection_credentials enable row level security;
alter table connection_credentials force row level security;
create policy workspace_isolation on connection_credentials
  using (workspace_id = app_workspace_id())
  with check (workspace_id = app_workspace_id());

create trigger connection_credentials_updated_at before update on connection_credentials
  for each row execute function set_updated_at();

grant select, insert, update, delete on connection_credentials to backcast_app, backcast_system;
