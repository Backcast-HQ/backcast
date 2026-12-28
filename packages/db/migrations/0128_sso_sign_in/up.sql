-- Signing in through an identity provider (ADR 0064). It starts a session held to the provider's own
-- workspace (0125) and never a full one: a session here comes either from a full sign-in or from a
-- provider, and one made on another host from a provider's session goes with it.

-- What we asked a provider, so that each answer is to a question of ours, once.
create table sso_requests (
  -- The SAML request's ID, which the answer names: 160 random bits.
  id text primary key check (id ~ '^_[0-9a-f]{40}$'),
  workspace_id uuid not null,
  provider_id uuid not null,
  -- The state in the asking browser's cookie, and where to go after, as in session_handoffs (0126).
  state_hash text not null check (state_hash ~ '^[0-9a-f]{64}$'),
  return_path text not null check (return_path ~ '^/([^/\\]|$)' and length(return_path) <= 4000),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '10 minutes',
  foreign key (workspace_id, provider_id)
    references sso_providers (workspace_id, id) on delete cascade
);
create index sso_requests_provider on sso_requests (workspace_id, provider_id);
create index sso_requests_expiry on sso_requests (expires_at);
alter table sso_requests enable row level security;
alter table sso_requests force row level security;
create policy system_all on sso_requests to backcast_system using (true) with check (true);
grant select, insert, delete on sso_requests to backcast_system;

alter table workspace_sessions
  alter column sign_in_id drop not null,
  add column provider_id uuid,
  -- The provider's session on the shared host this one was made from.
  add column parent_id uuid references workspace_sessions (id) on delete cascade,
  -- Removing a provider ends what it started.
  add constraint workspace_sessions_provider foreign key (workspace_id, provider_id)
    references sso_providers (workspace_id, id) on delete cascade,
  add constraint workspace_sessions_source
    check ((sign_in_id is null) <> (provider_id is null)
      and (parent_id is null or provider_id is not null));
create index workspace_sessions_parent on workspace_sessions (parent_id);
create index workspace_sessions_provider_idx on workspace_sessions (workspace_id, provider_id);

alter table session_handoffs
  alter column sign_in_id drop not null,
  add column provider_id uuid,
  add column parent_id uuid references workspace_sessions (id) on delete cascade,
  add constraint session_handoffs_provider foreign key (workspace_id, provider_id)
    references sso_providers (workspace_id, id) on delete cascade,
  -- An identity provider's own answer names an address, not yet anyone: who it is, and whether they
  -- join, is settled when the browser that asked presents the token, which knows who is signed in.
  alter column user_id drop not null,
  add column sso_email text check (sso_email = lower(sso_email)),
  add constraint session_handoffs_source
    check ((sign_in_id is null) <> (provider_id is null)
      and (parent_id is null or provider_id is not null)
      and (sso_email is not null) = (provider_id is not null and parent_id is null)
      and (sso_email is null) = (user_id is not null)),
  -- When the provider answered. Asking whether to sign someone else out makes a new token for the same
  -- answer, and none outlives it by more than ten minutes.
  add column sso_answered_at timestamptz,
  drop constraint session_handoffs_ttl,
  add constraint session_handoffs_ttl
    check (expires_at > created_at
      and (sso_email is null) = (sso_answered_at is null)
      and case when sso_email is null then expires_at <= created_at + interval '2 minutes'
        else expires_at <= sso_answered_at + interval '10 minutes' end),
  -- One to the shared host holds another host's address and path in its own.
  drop constraint session_handoffs_return_path_check,
  add constraint session_handoffs_return_path_check
    check (return_path ~ '^/([^/\\]|$)' and length(return_path) <= 4000);

-- Accounts an identity provider made. With no confirmed address and nothing in accounts, only
-- providers can sign in to one, so another may use it too. Any other account whose address was never
-- confirmed could be a stranger's, made first. Marked rather than guessed from an empty accounts:
-- Better Auth makes the user and then the password, so for a moment a sign-up has none either.
alter table users add column made_by_provider boolean not null default false;

-- Who left a workspace or was removed from it, by address: its identity provider can't add them
-- back, only an invitation can. By address and with no user, so it holds if the account goes too.
-- Nobody who left before this migration is here.
create table membership_departures (
  workspace_id uuid not null references workspaces (id) on delete cascade,
  email text not null check (email = lower(email)),
  left_at timestamptz not null default now(),
  primary key (workspace_id, email)
);
alter table membership_departures enable row level security;
alter table membership_departures force row level security;
create policy system_all on membership_departures to backcast_system using (true) with check (true);
grant select, insert, delete on membership_departures to backcast_system;

-- How the app role notes one, as it takes someone out: for its own workspace, and with no other
-- reach into the table. Runs as the migrating role, which row level security holds too.
create policy departures_recorded on membership_departures for insert to current_user
  with check (workspace_id = app_workspace_id());
create function record_departure(address text) returns void
  language sql
  security definer
  set search_path = pg_catalog, pg_temp
as $$
  insert into public.membership_departures (workspace_id, email)
    values (public.app_workspace_id(), pg_catalog.lower(address))
    on conflict do nothing
$$;
revoke all on function record_departure(text) from public;
grant execute on function record_departure(text) to backcast_app, backcast_system;
