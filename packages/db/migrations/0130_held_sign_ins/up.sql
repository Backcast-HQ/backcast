-- A sign-in with Google or Microsoft that has to wait for something more: the address has an account
-- that its owner never confirmed, or the provider doesn't vouch for the address (ADR 0065). What the
-- provider said is kept here for fifteen minutes, once, for the one browser that holds the token in a
-- cookie. None of the provider's own tokens are kept.
--
-- It says nothing about whether the address has an account: that's looked up when it's used.
--
-- A person's and not a workspace's, and read before anyone is signed in: like sessions (0003) and
-- setup_code (0118) it has no workspace_id, and only backcast_system reaches it, through its
-- system_all policy (ADR 0018). RLS is on and forced with no other policy, so any other role sees
-- nothing even if granted by mistake.
create table held_sign_ins (
  -- SHA-256 of the cookie's token, hex. The token has 256 random bits, so a slow hash adds nothing.
  token_hash text primary key check (token_hash ~ '^[0-9a-f]{64}$'),
  provider_id text not null check (provider_id in ('google', 'microsoft')),
  -- The provider's own id for the person.
  account_id text not null check (length(account_id) between 1 and 255),
  email text not null check (email = lower(email) and length(email) between 3 and 320),
  -- The name it gave, for an account made once the address is proven.
  name text check (length(name) <= 200),
  -- The provider vouches for the address. Never changes: a mailed link proves the address, and says
  -- nothing about whose the provider's account is.
  provider_vouched boolean not null,
  -- Whose the address is has been shown: the provider vouches, or a link mailed to it was opened.
  proven boolean not null,
  constraint held_sign_ins_proven check (proven or not provider_vouched),
  -- SHA-256, hex, of the token in the last link mailed to the address.
  link_hash text unique check (link_hash ~ '^[0-9a-f]{64}$'),
  wrong_passwords smallint not null default 0 check (wrong_passwords between 0 and 5),
  -- Where to go after. Checked again when it's used.
  return_path text not null check (length(return_path) <= 4000),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '15 minutes',
  constraint held_sign_ins_ttl
    check (expires_at > created_at and expires_at <= created_at + interval '15 minutes')
);
create index held_sign_ins_email on held_sign_ins (email);
create index held_sign_ins_expiry on held_sign_ins (expires_at);

alter table held_sign_ins enable row level security;
alter table held_sign_ins force row level security;
create policy system_all on held_sign_ins to backcast_system using (true) with check (true);

grant select, insert, delete on held_sign_ins to backcast_system;
-- Never whose it is, or for how long.
grant update (proven, link_hash, wrong_passwords) on held_sign_ins to backcast_system;
