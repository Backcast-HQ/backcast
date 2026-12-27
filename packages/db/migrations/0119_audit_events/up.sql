-- The audit log (ADR 0061): who changed what in a workspace, and when, written in the same
-- transaction as the change. Only for workspaces a host turned it on for; with no host the table
-- stays empty. Rows go with their workspace, or when a host prunes them.
create table audit_events (
  workspace_id uuid not null references workspaces (id) on delete cascade,
  id uuid primary key default gen_random_uuid(),
  -- The clock, not the transaction's start, so the events of one transaction keep their order.
  at timestamptz not null default clock_timestamp(),
  -- Who: a person, a host's staff viewing as a person (staff_email, ADR 0030), an API key, or the
  -- system. Name and address are as they were at the time. The user id is no foreign key: it stays,
  -- leading nowhere, once the account is deleted (the trigger below blanks the rest).
  actor_kind text not null check (actor_kind in ('user', 'staff', 'api_key', 'system')),
  actor_user_id uuid,
  actor_name text check (length(actor_name) <= 200),
  actor_email text check (length(actor_email) <= 320),
  staff_email text check (length(staff_email) <= 320),
  api_key_id text check (length(api_key_id) <= 64),
  api_key_label text check (length(api_key_label) <= 200),
  -- '<thing>.<verb>', from AUDIT_ACTIONS (packages/db/src/audit.ts).
  action text not null check (action ~ '^[a-z_]{1,40}\.[a-z_]{1,40}$'),
  target_type text check (target_type ~ '^[a-z_]{1,40}$'),
  target_id text check (length(target_id) <= 200),
  target_label text check (length(target_label) <= 200),
  -- One of the core's own sentences, never text from data.
  summary text not null check (length(summary) between 1 and 300),
  -- Only on sign-ins and the start of a session as a member.
  ip text check (length(ip) <= 64),
  user_agent text check (length(user_agent) <= 512),
  constraint audit_events_actor check (
    case actor_kind
      when 'user' then staff_email is null and api_key_id is null and api_key_label is null
      when 'staff' then staff_email is not null and actor_user_id is not null
        and api_key_id is null and api_key_label is null
      when 'api_key' then api_key_id is not null and api_key_label is not null
        and staff_email is null and actor_user_id is null and actor_name is null
        and actor_email is null
      else staff_email is null and api_key_id is null and api_key_label is null
        and actor_user_id is null and actor_name is null and actor_email is null
    end
  ),
  constraint audit_events_target check (
    target_type is not null or (target_id is null and target_label is null)
  ),
  constraint audit_events_client check (
    (ip is null and user_agent is null) or action like 'auth.%' or action = 'operate_as.opened'
  )
);
-- A workspace's log, newest first, a page at a time.
create index audit_events_workspace on audit_events (workspace_id, at desc, id desc);
-- Finding a deleted account's events, whoever's workspace they're in.
create index audit_events_actor_user on audit_events (actor_user_id)
  where actor_user_id is not null;
create index audit_events_target_member on audit_events (target_id)
  where target_type = 'member';
create index audit_events_target_invitation on audit_events (lower(target_label))
  where target_type = 'invitation';
-- A session's start, which its opening and end are recorded from.
create index audit_events_target_session on audit_events (target_id)
  where target_type = 'operate_as_session';

alter table audit_events enable row level security;
alter table audit_events force row level security;
create policy workspace_isolation on audit_events
  using (workspace_id = app_workspace_id())
  with check (workspace_id = app_workspace_id());
create policy system_all on audit_events to backcast_system using (true) with check (true);

-- Append-only for the app: no update, no delete, and an event's id and time aren't its to choose.
grant select on audit_events to backcast_app, backcast_system;
grant insert (workspace_id, actor_kind, actor_user_id, actor_name, actor_email, staff_email,
  api_key_id, api_key_label, action, target_type, target_id, target_label, summary, ip, user_agent)
  on audit_events to backcast_app, backcast_system;
-- backcast_system prunes, and blanks what identifies someone whose account is deleted.
grant delete on audit_events to backcast_system;
grant update (actor_name, actor_email, target_label, ip, user_agent) on audit_events
  to backcast_system;

-- Deleting an account blanks what identifies the person in every workspace's log, in the same
-- transaction, whatever deleted it. It runs as whoever deletes the account: backcast_system, the
-- only role granted that.
create function forget_audit_person() returns trigger
  language plpgsql
  set search_path = pg_catalog, public
as $$
begin
  update public.audit_events
    set actor_name = null, actor_email = null, ip = null, user_agent = null
    where actor_user_id = old.id;
  update public.audit_events
    set target_label = null, ip = null, user_agent = null
    where target_type = 'member' and target_id = old.id::text;
  update public.audit_events
    set target_label = null
    where target_type = 'invitation' and lower(target_label) = lower(old.email);
  return old;
end
$$;
create trigger forget_audit_person before delete on users
  for each row execute function forget_audit_person();
