-- Logins, linked to connections many to many (ADR 0010). A login is one authorization with a
-- platform, owned by the workspace, and holds the sealed credentials; a connection is one
-- platform account for one client, and lists the logins that reach it in priority order.
-- connection_credentials stays until the credential store moves to logins (the next migration).

create table logins (
  workspace_id uuid not null references workspaces (id) on delete cascade,
  id uuid not null,
  provider text not null check (provider ~ '^[a-z][a-z0-9-]{1,40}$'),
  label text not null check (length(label) between 1 and 200),
  -- The platform's id for the person (connector's identityKey), or a keyed fingerprint of the
  -- credentials where they name no person. Never the credentials themselves.
  identity_key text not null
    check (length(identity_key) between 1 and 200 and identity_key = btrim(identity_key)),
  -- A dead login waits for a person to reconnect it, for every connection that uses it.
  status text not null default 'ok' check (status in ('ok', 'reauth_required')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (workspace_id, id),
  unique (id),
  -- Adding the same login twice updates it.
  unique (workspace_id, provider, identity_key),
  -- The target of connection_logins' provider-checked reference.
  unique (workspace_id, id, provider)
);

create table login_credentials (
  workspace_id uuid not null,
  login_id uuid not null,
  -- Vault ciphertext: tv1.<key version>.<sealed>. Never logged or sent to the browser.
  sealed text not null check (sealed ~ '^tv1\.[1-9][0-9]*\..+$'),
  -- When the access token expires, or null if it doesn't (an API key).
  expires_at timestamptz,
  updated_at timestamptz not null default now(),
  primary key (workspace_id, login_id),
  foreign key (workspace_id, login_id) references logins (workspace_id, id) on delete cascade
);

alter table connections add constraint connections_workspace_id_id_provider_key
  unique (workspace_id, id, provider);

create table connection_logins (
  workspace_id uuid not null,
  connection_id uuid not null,
  login_id uuid not null,
  -- Carried so both references check it: a login only serves its own provider's connections.
  provider text not null,
  -- Tried lowest first. Deferrable, so two links can swap places in one transaction; that also
  -- means it can't be an ON CONFLICT target, so new links take max(priority) + 1 instead.
  priority integer not null check (priority >= 0),
  last_ok_at timestamptz,
  failures integer not null default 0 check (failures >= 0),
  -- A link that can't reach the account, or whose login quota ran out, waits until then.
  not_before timestamptz,
  -- The error class of the last failure (AccessDeniedError), never its message.
  last_error text check (last_error ~ '^[A-Za-z][A-Za-z0-9_]{0,59}$'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (workspace_id, connection_id, login_id),
  constraint connection_logins_priority_key unique (workspace_id, connection_id, priority)
    deferrable initially immediate,
  foreign key (workspace_id, connection_id, provider)
    references connections (workspace_id, id, provider) on delete cascade,
  foreign key (workspace_id, login_id, provider)
    references logins (workspace_id, id, provider) on delete cascade
);

-- Every connection a login serves, for reconnecting or removing it.
create index connection_logins_login_idx on connection_logins (workspace_id, login_id);

alter table logins enable row level security;
alter table logins force row level security;
create policy workspace_isolation on logins
  using (workspace_id = app_workspace_id())
  with check (workspace_id = app_workspace_id());

alter table login_credentials enable row level security;
alter table login_credentials force row level security;
create policy workspace_isolation on login_credentials
  using (workspace_id = app_workspace_id())
  with check (workspace_id = app_workspace_id());

alter table connection_logins enable row level security;
alter table connection_logins force row level security;
create policy workspace_isolation on connection_logins
  using (workspace_id = app_workspace_id())
  with check (workspace_id = app_workspace_id());

create trigger logins_updated_at before update on logins
  for each row execute function set_updated_at();
create trigger login_credentials_updated_at before update on login_credentials
  for each row execute function set_updated_at();
create trigger connection_logins_updated_at before update on connection_logins
  for each row execute function set_updated_at();

grant select, insert, update, delete on logins, login_credentials, connection_logins
  to backcast_app, backcast_system;
