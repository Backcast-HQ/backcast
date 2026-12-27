-- Plugin email to people outside the workspace (ADR 0059). No address is stored, here or in
-- plugin_emails: `address_hash` is an HMAC under a key derived from the workspace's own data key
-- (the vault's fingerprint), so it recognizes an address that comes round again, matches nothing in
-- another workspace, and means nothing once the workspace's keys are gone.
--
-- One row per address and kind of email a plugin has sent, made with the first send. Its link's
-- token is `<id>_<secret>`, like a share link's: the id finds the row, a SHA-256 checks the secret.
create table outside_recipients (
  workspace_id uuid not null references workspaces (id) on delete cascade,
  id text primary key check (id ~ '^[a-z0-9]{16}$'),
  plugin text not null check (plugin <> ''),
  kind text not null check (kind ~ '^[a-z0-9][a-z0-9_-]{0,63}$'),
  address_hash text not null check (address_hash ~ '^fp1\.[A-Za-z0-9_-]{43}$'),
  secret_hash text not null check (secret_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now(),
  -- Set by the reader, never by a plugin or the team, and never cleared.
  unsubscribed_at timestamptz,
  unique (workspace_id, plugin, kind, address_hash)
);

-- Only backcast_system reaches it (ADR 0018): a reader has no workspace, and a plugin's send runs
-- as that role. RLS is on and forced with no other policy.
alter table outside_recipients enable row level security;
alter table outside_recipients force row level security;
create policy system_all on outside_recipients to backcast_system using (true) with check (true);
grant select, insert on outside_recipients to backcast_system;
grant update (unsubscribed_at) on outside_recipients to backcast_system;

-- A send outside: who it was addressed to and who it failed for, by the same hashes.
alter table plugin_emails drop constraint plugin_emails_audience_check;
alter table plugin_emails
  add constraint plugin_emails_audience_check
    check (audience in ('owners', 'members', 'user', 'outside')),
  add column outside text[] not null default '{}',
  add column outside_failed text[] not null default '{}';
-- The limits on outside email count every plugin and kind together, on the whole install.
create index plugin_emails_outside on plugin_emails (created_at) where audience = 'outside';
