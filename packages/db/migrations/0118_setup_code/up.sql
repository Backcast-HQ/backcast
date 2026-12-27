-- The one-time setup code for the first account. A fresh install has no users, and until now the
-- first person to reach the sign-up page became its owner: a public domain shows up in Certificate
-- Transparency logs minutes after it gets a certificate, so a scanner could claim it first. While
-- no user exists, the web app makes a code at startup, prints it once to its own log, and keeps
-- only a SHA-256 of it here; the first password sign-up must bring it (packages/auth). It holds
-- only while users is empty, so the first account spends it, and the row is deleted then.
--
-- Not tenant data, and read before anyone is signed in: like release_check (0058), only
-- backcast_system reaches it, through its system_all policy (ADR 0018). RLS is on and forced with
-- no other policy, so any other role sees nothing even if granted by mistake.
create table setup_code (
  -- Always 1: the table holds one row, the latest code. A new one replaces it.
  id smallint primary key default 1 check (id = 1),
  -- SHA-256 of the code, hex. The code has 125 random bits, so a slow hash adds nothing.
  code_hash text not null check (code_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now()
);

alter table setup_code enable row level security;
alter table setup_code force row level security;
create policy system_all on setup_code to backcast_system using (true) with check (true);

grant select, insert, update, delete on setup_code to backcast_system;
