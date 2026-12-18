-- Email a plugin sent through the core's email setup (cloud request CR-22; ADR 0039, "Amended at
-- build: email from plugins"). One row per send a plugin asked for, whatever came of it, so a host
-- can show what went out and support can tell whether a message did. The hourly limits count the
-- recipients of the rows that tried to send ('sent' and 'failed') per plugin and kind.
--
-- No addresses: recipients are user ids, and the message itself isn't kept. Rows go with their
-- workspace.
create table plugin_emails (
  workspace_id uuid not null references workspaces (id) on delete cascade,
  id uuid primary key default gen_random_uuid(),
  plugin text not null check (plugin <> ''),
  -- The plugin's name for the kind of email, counted toward a limit of its own.
  kind text not null check (kind ~ '^[a-z0-9][a-z0-9_-]{0,63}$'),
  audience text not null check (audience in ('owners', 'members', 'user')),
  -- Who it was for, at the time: the members it was addressed to.
  recipients uuid[] not null default '{}',
  -- Those of them it couldn't be sent to.
  failed uuid[] not null default '{}',
  result text not null check (result in ('sent', 'failed', 'limited', 'off', 'not_needed')),
  created_at timestamptz not null default now()
);
-- The limits read the last hour per plugin and kind, in a workspace and on the install; a host
-- reads a workspace's newest first.
create index plugin_emails_kind on plugin_emails (plugin, kind, created_at);
create index plugin_emails_workspace on plugin_emails (workspace_id, created_at);

-- Only backcast_system reaches it (ADR 0018). RLS is on and forced with no other policy, so any
-- other role sees nothing even if granted by mistake.
alter table plugin_emails enable row level security;
alter table plugin_emails force row level security;
create policy system_all on plugin_emails to backcast_system using (true) with check (true);
grant select, insert, update on plugin_emails to backcast_system;
