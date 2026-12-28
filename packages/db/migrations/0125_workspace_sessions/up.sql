-- Sessions held to one workspace on one host (ADR 0063). Better Auth's `sessions` open everything a
-- person has; one of these opens a single workspace, for a sign-in on a host whose DNS someone else
-- controls: whoever reads its cookie gets that workspace and nothing more.
--
-- A table of its own, so Better Auth, whose routes list sessions and change accounts, never knows
-- one. Read before any workspace is known, by the cookie's token, so only backcast_system reaches
-- it. The app role is granted nothing.
create table workspace_sessions (
  id uuid primary key default gen_random_uuid(),
  -- SHA-256 of the cookie's token, hex. The token has 256 random bits, so a slow hash adds nothing.
  token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  workspace_id uuid not null,
  user_id uuid not null,
  -- The one host its cookie counts on: a lowercase name, with no port.
  host text not null check (host = lower(host) and length(host) between 1 and 253),
  -- The sign-in it came from. Signing out deletes that, and this with it.
  sign_in_id uuid not null references sessions (id) on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  -- Someone removed from the workspace has no session in it. Deleting the workspace or the account
  -- deletes the membership, and so this too.
  foreign key (workspace_id, user_id)
    references memberships (workspace_id, user_id) on delete cascade,
  -- Two weeks at most, and never renewed: no role may update a row.
  constraint workspace_sessions_ttl
    check (expires_at > created_at and expires_at <= created_at + interval '14 days')
);
create index workspace_sessions_member on workspace_sessions (workspace_id, user_id);
create index workspace_sessions_sign_in on workspace_sessions (sign_in_id);
create index workspace_sessions_expiry on workspace_sessions (expires_at);

alter table workspace_sessions enable row level security;
alter table workspace_sessions force row level security;
create policy system_all on workspace_sessions to backcast_system using (true) with check (true);

grant select, insert, delete on workspace_sessions to backcast_system;
