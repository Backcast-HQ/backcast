-- Links that set a new password (ADR 0065): one mailed to an account's address, or one the server's
-- operator printed with `backcast reset-password`. Good once, for half an hour.
--
-- A person's and not a workspace's, and read before anyone is signed in: like sessions (0003) and
-- held_sign_ins (0130) it has no workspace_id, and only backcast_system reaches it, through its
-- system_all policy (ADR 0018). RLS is on and forced with no other policy, so any other role sees
-- nothing even if granted by mistake.
create table password_resets (
  -- SHA-256 of the link's token, hex. The token has 256 random bits, so a slow hash adds nothing.
  token_hash text primary key check (token_hash ~ '^[0-9a-f]{64}$'),
  user_id uuid not null references users (id) on delete cascade,
  -- It went to the account's address, so using it shows whose the address is. The operator's went
  -- wherever they sent it, and shows nothing.
  mailed boolean not null,
  -- This link itself was emailed, so it counts toward what the address may be sent. Not every one that
  -- proves the address was: the page a confirmation link opens makes one too.
  sent boolean not null default false check (mailed or not sent),
  -- A change on the account page ended it. Kept until it would have run out, so what the address was
  -- sent, and how often its links were ended, can still be counted.
  ended_at timestamptz,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '30 minutes',
  constraint password_resets_ttl
    check (expires_at > created_at and expires_at <= created_at + interval '30 minutes')
);
create index password_resets_user_id_idx on password_resets (user_id);
create index password_resets_expiry on password_resets (expires_at);

alter table password_resets enable row level security;
alter table password_resets force row level security;
create policy system_all on password_resets to backcast_system using (true) with check (true);

grant select, insert, delete on password_resets to backcast_system;
-- Never whose it is, or for how long.
grant update (ended_at) on password_resets to backcast_system;
