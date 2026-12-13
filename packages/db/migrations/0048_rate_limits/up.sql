-- Attempt counts for the sign-in, sign-up and verification email limits, shared by every web
-- process: with several web replicas behind a load balancer, each counting in its own memory gave
-- every replica a full allowance. One row per limited key and fixed window. Keys are an HMAC of the
-- address or email with the install's secret, never the address or email itself.
--
-- Not tenant data: limits apply before a workspace is known. Like the sign-in tables (0003), only
-- backcast_system reaches it, through its system_all policy (ADR 0018). RLS is on and forced with
-- no other policy, so any other role sees nothing even if granted by mistake.
create table rate_limits (
  key text primary key check (length(key) between 1 and 200),
  window_start timestamptz not null,
  -- When the window ends: a row past it counts for nothing, and is deleted when a sweep finds it.
  expires_at timestamptz not null,
  count integer not null check (count >= 0),
  constraint rate_limits_window check (expires_at > window_start)
);

create index rate_limits_expires_at_idx on rate_limits (expires_at);

alter table rate_limits enable row level security;
alter table rate_limits force row level security;
create policy system_all on rate_limits to backcast_system using (true) with check (true);

grant select, insert, update, delete on rate_limits to backcast_system;
