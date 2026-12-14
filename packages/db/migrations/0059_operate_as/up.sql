-- Operate as (ADR 0030): a time-limited session as a member, started by a plugin for its staff, so
-- they see what the member sees. One row per session, kept for the life of the workspace as its
-- record: who asked, as whom, why, in which mode, and when it started, was opened and ended.
--
-- Two secrets belong to a session and only their SHA-256 (hex) is stored: the one-use link's token,
-- and the cookie's token, made when the link is opened. Both have 256 random bits, so a slow hash
-- adds nothing.
create table operate_as_sessions (
  workspace_id uuid not null references workspaces (id) on delete cascade,
  id uuid primary key default gen_random_uuid(),
  -- The member viewed as. Deleting their account deletes their sessions' records.
  user_id uuid not null references users (id) on delete cascade,
  -- The plugin that asked for it: only that plugin may end it early.
  started_by text not null check (length(started_by) between 1 and 200),
  -- The staff member, as the plugin names them: the host authenticates its own staff.
  staff_name text not null check (length(btrim(staff_name)) between 1 and 200),
  staff_email text not null check (length(staff_email) between 3 and 320),
  reason text not null check (length(btrim(reason)) between 1 and 500),
  -- Read only unless true; even then, some changes are never allowed (enforced by the app).
  write boolean not null default false,
  started_at timestamptz not null default now(),
  link_token_hash text not null unique check (link_token_hash ~ '^[0-9a-f]{64}$'),
  link_expires_at timestamptz not null,
  redeemed_at timestamptz,
  -- Where the link was opened from, for the record: the client's address and browser, as the
  -- request reported them.
  redeemed_ip text check (length(redeemed_ip) <= 64),
  redeemed_user_agent text check (length(redeemed_user_agent) <= 512),
  session_token_hash text unique check (session_token_hash ~ '^[0-9a-f]{64}$'),
  expires_at timestamptz not null,
  ended_at timestamptz,
  end_reason text check (end_reason in ('ended', 'expired', 'link_unused', 'hook_failed')),
  -- When the host hook was told of the end: at most once per session.
  end_notified_at timestamptz,
  -- Thirty minutes at most, and never renewed: nothing updates expires_at.
  constraint operate_as_sessions_ttl
    check (expires_at > started_at and expires_at <= started_at + interval '30 minutes'),
  constraint operate_as_sessions_link
    check (link_expires_at > started_at and link_expires_at <= started_at + interval '2 minutes'
      and link_expires_at <= expires_at),
  constraint operate_as_sessions_redeemed
    check ((redeemed_at is null) = (session_token_hash is null)),
  constraint operate_as_sessions_ended check ((ended_at is null) = (end_reason is null)),
  constraint operate_as_sessions_notified check (end_notified_at is null or ended_at is not null)
);
create index operate_as_sessions_workspace on operate_as_sessions (workspace_id, started_at);
-- The sweep: sessions still running, and ended ones the host hasn't heard end.
create index operate_as_sessions_running on operate_as_sessions (expires_at)
  where ended_at is null;
create index operate_as_sessions_unnotified on operate_as_sessions (ended_at)
  where ended_at is not null and end_notified_at is null;

alter table operate_as_sessions enable row level security;
alter table operate_as_sessions force row level security;
create policy workspace_isolation on operate_as_sessions
  using (workspace_id = app_workspace_id())
  with check (workspace_id = app_workspace_id());
create policy system_all on operate_as_sessions to backcast_system using (true) with check (true);

-- Started inside the workspace, as the app, after checking the member; opened, checked on each
-- request, ended and swept as backcast_system, which finds a session by its token before any
-- workspace is known. Rows are never deleted by the app, and backcast_system can change only what
-- opening and ending a session sets: never who, as whom, why, the mode or the expiry.
grant select, insert on operate_as_sessions to backcast_app;
grant select on operate_as_sessions to backcast_system;
grant update (redeemed_at, redeemed_ip, redeemed_user_agent, session_token_hash, ended_at,
  end_reason, end_notified_at) on operate_as_sessions to backcast_system;
