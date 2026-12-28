-- Handing a sign-in on the shared host over to a workspace's custom domain (ADR 0063). Cookies can't
-- cross, so the shared host gives the browser a token that starts one workspace_sessions row there:
-- once, within two minutes, and only in the browser that asked.
--
-- A row is deleted when its token is presented, right or wrong, so what's here is unspent. Like
-- workspace_sessions (0125), only backcast_system reaches it.
create table session_handoffs (
  -- SHA-256 of the token, hex.
  token_hash text primary key check (token_hash ~ '^[0-9a-f]{64}$'),
  -- SHA-256, hex, of the state in the cookie the asking browser holds on the custom domain. A token
  -- presented without that cookie starts nothing, so a leaked link signs nobody in, and an
  -- attacker's own token signs nobody in to the attacker's account.
  state_hash text not null check (state_hash ~ '^[0-9a-f]{64}$'),
  workspace_id uuid not null,
  user_id uuid not null,
  host text not null check (host = lower(host) and length(host) between 1 and 253),
  sign_in_id uuid not null references sessions (id) on delete cascade,
  -- Where to go after: a path on that host, never another address.
  return_path text not null check (return_path ~ '^/([^/\\]|$)' and length(return_path) <= 2000),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  foreign key (workspace_id, user_id)
    references memberships (workspace_id, user_id) on delete cascade,
  constraint session_handoffs_ttl
    check (expires_at > created_at and expires_at <= created_at + interval '2 minutes')
);
create index session_handoffs_member on session_handoffs (workspace_id, user_id);
create index session_handoffs_sign_in on session_handoffs (sign_in_id);

alter table session_handoffs enable row level security;
alter table session_handoffs force row level security;
create policy system_all on session_handoffs to backcast_system using (true) with check (true);

grant select, insert, delete on session_handoffs to backcast_system;
