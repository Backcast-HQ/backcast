-- Connection alerts: one row per episode of a connection being down, from the sync that found it
-- failing or needing a sign-in to the check that found it healthy again. The worker opens and
-- closes episodes and emails the workspace's owners and admins once when one opens and once when
-- it recovers. The sent times say an episode's emails were queued; connection_alert_emails makes
-- each one go once per person, however often it's queued or retried.
create table connection_alerts (
  workspace_id uuid not null references workspaces (id) on delete cascade,
  id uuid not null unique,
  connection_id uuid not null,
  -- failing: its syncs fail. reauth: a login needs someone to sign in again.
  reason text not null check (reason in ('failing', 'reauth')),
  opened_at timestamptz not null default now(),
  -- When the "down" emails were handed to their jobs (or logged, without email set up).
  down_sent_at timestamptz,
  closed_at timestamptz,
  -- recovered: healthy again. stopped: paused, so no longer watched, and no email.
  closed_as text check (closed_as in ('recovered', 'stopped')),
  -- When the "recovered" emails were handed to their jobs. Only an episode whose "down" emails
  -- went out gets them.
  recovered_sent_at timestamptz,
  -- When a check last looked at it, so the sweep takes the longest-unchecked first.
  checked_at timestamptz not null default now(),
  constraint connection_alerts_closed check ((closed_at is null) = (closed_as is null)),
  primary key (workspace_id, id),
  -- Removing a connection removes its episodes, with no email.
  foreign key (workspace_id, connection_id)
    references connections (workspace_id, id) on delete cascade
);

-- At most one open episode per connection: two checks finding it down open one between them.
create unique index connection_alerts_open_idx on connection_alerts (workspace_id, connection_id)
  where closed_at is null;
-- The sweep's work: open episodes, and recovered ones whose "recovered" emails haven't gone.
create index connection_alerts_pending_idx on connection_alerts (checked_at)
  where closed_at is null
    or (closed_as = 'recovered' and down_sent_at is not null and recovered_sent_at is null);

alter table connection_alerts enable row level security;
alter table connection_alerts force row level security;
create policy workspace_isolation on connection_alerts
  using (workspace_id = app_workspace_id())
  with check (workspace_id = app_workspace_id());

grant select, insert, update, delete on connection_alerts to backcast_app;
-- The sweep finds the episodes with work left, in every workspace.
grant select on connection_alerts to backcast_system;

-- One row per email sent: an episode's "down" or "recovered" to one person. The email job inserts
-- it in the transaction that sends, so a second job for the same email, or a retry after a send,
-- sends nothing; a send the server refused rolls it back for the retry.
create table connection_alert_emails (
  workspace_id uuid not null,
  alert_id uuid not null,
  kind text not null check (kind in ('down', 'recovered')),
  user_id uuid not null references users (id) on delete cascade,
  sent_at timestamptz not null default now(),
  primary key (workspace_id, alert_id, kind, user_id),
  foreign key (workspace_id, alert_id)
    references connection_alerts (workspace_id, id) on delete cascade
);

alter table connection_alert_emails enable row level security;
alter table connection_alert_emails force row level security;
create policy workspace_isolation on connection_alert_emails
  using (workspace_id = app_workspace_id())
  with check (workspace_id = app_workspace_id());

grant select, insert, update, delete on connection_alert_emails to backcast_app;

-- Each member's own choice: owners and admins get connection alerts unless they turn them off.
alter table memberships add column connection_alerts boolean not null default true;
