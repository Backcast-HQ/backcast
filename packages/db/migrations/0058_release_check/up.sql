-- What the worker's daily update check last found (issue #192): the newest Backcast release on
-- GitHub, and the newest whose notes mark it a security release. One row for the whole install,
-- since a release isn't any one workspace's. Compared with the version an install runs, it says
-- whether a newer release, or a newer security release, is out.
--
-- Not tenant data: like rate_limits (0048), only backcast_system reaches it, through its system_all
-- policy (ADR 0018). RLS is on and forced with no other policy, so any other role sees nothing even
-- if granted by mistake.
create table release_check (
  -- Always 1: the table holds one row.
  id smallint primary key default 1 check (id = 1),
  checked_at timestamptz not null,
  latest_version text not null check (length(latest_version) between 5 and 100),
  -- Null when none of the releases read is a security release.
  security_version text check (length(security_version) between 5 and 100),
  -- The security release whose email went to workspace owners, so each goes once.
  security_emailed_version text check (length(security_emailed_version) between 5 and 100)
);

alter table release_check enable row level security;
alter table release_check force row level security;
create policy system_all on release_check to backcast_system using (true) with check (true);

grant select, insert, update, delete on release_check to backcast_system;
