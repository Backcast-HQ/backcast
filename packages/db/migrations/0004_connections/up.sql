-- Connections and per-stream sync state (ADR 0004). A connection is one platform account for one
-- client; sync_state mirrors the connector SDK's StreamState, one row per connection and stream.
-- Credentials live in their own table, so listing connections can never carry them.

-- Keeps updated_at current on every update.
create function set_updated_at() returns trigger language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

create table connections (
  workspace_id uuid not null references workspaces (id) on delete cascade,
  id uuid not null,
  client_id uuid not null,
  -- The connector id from the SDK: `shopify`, `google-ads`.
  provider text not null check (provider ~ '^[a-z][a-z0-9-]{1,40}$'),
  -- The platform's id for the account, as the connector's config stores it.
  external_account_id text not null check (length(external_account_id) between 1 and 200),
  name text not null check (length(name) between 1 and 200),
  -- Non-secret settings, validated by the connector's configSchema (including a chosen apiVersion).
  config jsonb not null default '{}' check (jsonb_typeof(config) = 'object'),
  -- From describeAccount: the zone the platform reports days in and the currency amounts come in.
  -- The SDK checks the zone is IANA; this only rejects offsets and abbreviations like 'CST'.
  account_time_zone text check (account_time_zone ~ '^[A-Z][A-Za-z_]*(/[A-Z0-9][A-Za-z0-9_+-]*)+$'
    or account_time_zone = 'UTC'),
  account_currency char(3) check (account_currency ~ '^[A-Z]{3}$'),
  -- enabled: data keeps loading. in_reports: its data answers queries. Never pause loading to
  -- change what a report counts (ADR 0004).
  enabled boolean not null default true,
  in_reports boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (workspace_id, id),
  unique (id),
  -- The client must be in the same workspace.
  foreign key (workspace_id, client_id) references clients (workspace_id, id) on delete cascade,
  -- One connection per account per client. The same account can serve two clients.
  unique (workspace_id, client_id, provider, external_account_id)
);

-- One row per connection once credentials are saved. Read only by the worker, through the
-- SDK's CredentialStore; no query that lists connections touches this table.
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

create table sync_state (
  workspace_id uuid not null,
  connection_id uuid not null,
  stream text not null check (stream ~ '^[a-z][a-z0-9_]{1,60}$'),
  cursor text,
  backfilled_from date,
  last_success_at timestamptz,
  status text not null default 'ok'
    check (status in ('ok', 'failing', 'reauth_required', 'quota_exhausted')),
  consecutive_failures integer not null default 0 check (consecutive_failures >= 0),
  not_before timestamptz,
  last_full_at timestamptz,
  updated_at timestamptz not null default now(),
  primary key (workspace_id, connection_id, stream),
  foreign key (workspace_id, connection_id)
    references connections (workspace_id, id) on delete cascade
);

alter table connections enable row level security;
alter table connections force row level security;
create policy workspace_isolation on connections
  using (workspace_id = app_workspace_id())
  with check (workspace_id = app_workspace_id());

alter table connection_credentials enable row level security;
alter table connection_credentials force row level security;
create policy workspace_isolation on connection_credentials
  using (workspace_id = app_workspace_id())
  with check (workspace_id = app_workspace_id());

alter table sync_state enable row level security;
alter table sync_state force row level security;
create policy workspace_isolation on sync_state
  using (workspace_id = app_workspace_id())
  with check (workspace_id = app_workspace_id());

create trigger connections_updated_at before update on connections
  for each row execute function set_updated_at();
create trigger connection_credentials_updated_at before update on connection_credentials
  for each row execute function set_updated_at();
create trigger sync_state_updated_at before update on sync_state
  for each row execute function set_updated_at();

grant select, insert, update, delete on connections, connection_credentials, sync_state
  to backcast_app, backcast_system;
