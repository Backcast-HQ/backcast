-- Tenancy core (ADR 0001, ADR 0004): workspaces, users, memberships, clients.
-- Roles backcast_app and backcast_system are created by ensureRoles() before migrations run.

-- The current workspace and user, from transaction-local settings. A pooled connection that has
-- used a setting before reports '' rather than null once the transaction ends, so empty means unset.
create function app_workspace_id() returns uuid language sql stable
  as $$ select nullif(current_setting('app.workspace_id', true), '')::uuid $$;
create function app_user_id() returns uuid language sql stable
  as $$ select nullif(current_setting('app.user_id', true), '')::uuid $$;

create table workspaces (
  id uuid primary key,
  name text not null check (length(name) between 1 and 200),
  slug text not null unique check (slug ~ '^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$'),
  default_currency char(3) not null default 'USD' check (default_currency ~ '^[A-Z]{3}$'),
  default_time_zone text not null default 'UTC',
  created_at timestamptz not null default now()
);

-- Not tenant-owned (ADR 0001 appendix): a person can belong to several workspaces.
create table users (
  id uuid primary key,
  email text not null check (email = lower(email)),
  name text,
  created_at timestamptz not null default now(),
  constraint users_email_key unique (email)
);

create table memberships (
  workspace_id uuid not null references workspaces (id) on delete cascade,
  user_id uuid not null references users (id) on delete cascade,
  role text not null check (role in ('owner', 'admin', 'member')),
  created_at timestamptz not null default now(),
  primary key (workspace_id, user_id)
);
create index memberships_user_id_idx on memberships (user_id);

create table clients (
  workspace_id uuid not null references workspaces (id) on delete cascade,
  id uuid not null,
  name text not null check (length(name) between 1 and 200),
  reporting_time_zone text not null,
  reporting_currency char(3) not null check (reporting_currency ~ '^[A-Z]{3}$'),
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  primary key (workspace_id, id),
  unique (id)
);

-- Row level security. An unset workspace or user is null, so nothing matches: fail closed.
alter table workspaces enable row level security;
alter table workspaces force row level security;
create policy workspace_isolation on workspaces
  using (id = app_workspace_id())
  with check (id = app_workspace_id());

alter table users enable row level security;
alter table users force row level security;
create policy self on users
  using (id = app_user_id())
  with check (id = app_user_id());

alter table memberships enable row level security;
alter table memberships force row level security;
create policy workspace_isolation on memberships
  using (workspace_id = app_workspace_id())
  with check (workspace_id = app_workspace_id());
-- A signed-in user can list their own memberships before choosing a workspace. Read only.
create policy own_memberships on memberships for select
  using (user_id = app_user_id());

alter table clients enable row level security;
alter table clients force row level security;
create policy workspace_isolation on clients
  using (workspace_id = app_workspace_id())
  with check (workspace_id = app_workspace_id());

grant select, insert, update on workspaces to backcast_app;
grant select, insert, update on users to backcast_app;
grant select, insert, update, delete on memberships to backcast_app;
grant select, insert, update, delete on clients to backcast_app;
grant select, insert, update, delete on workspaces, users, memberships, clients to backcast_system;
