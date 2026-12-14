-- Deleting a workspace (ADR 0039). An owner, or a host through deleteWorkspace, schedules it; the
-- workspace is locked until delete_after, when the worker's purge removes it. Until then any owner
-- can cancel, which clears these columns.
--
-- workspaces keeps its policies and grants: backcast_app sets and clears these inside the
-- workspace, and backcast_system reads and writes them through its system_all policy.
alter table workspaces
  add column deletion_requested_at timestamptz,
  -- An owner from settings, or a host through deleteWorkspace.
  add column deletion_origin text check (deletion_origin in ('owner', 'host')),
  -- Who asked: an owner, or null for a host (and once that person's account is gone).
  add column deletion_requested_by uuid references users (id) on delete set null,
  add column delete_after timestamptz,
  -- When the worker emailed the owners that it's scheduled, so they hear once per request.
  add column deletion_announced_at timestamptz,
  -- When the purge started (or a host deleted immediately): from then on it can't be canceled.
  add column deletion_started_at timestamptz,
  add constraint workspaces_deletion
    check ((deletion_requested_at is null) = (delete_after is null)
      and (deletion_requested_at is null) = (deletion_origin is null)),
  add constraint workspaces_deletion_by
    check (deletion_requested_by is null or deletion_requested_at is not null),
  add constraint workspaces_deletion_announced
    check (deletion_announced_at is null or deletion_requested_at is not null),
  add constraint workspaces_deletion_started
    check (deletion_started_at is null or deletion_requested_at is not null);
-- The purge sweep: workspaces whose time has come.
create index workspaces_delete_after on workspaces (delete_after) where delete_after is not null;

-- The tombstone: that a workspace was deleted on purpose, and when. No name, no slug, no people,
-- no client data, and no foreign key, since it outlives its workspace. Written when the purge
-- starts (or when a host deletes immediately), finished when the workspace row is gone.
create table workspace_deletions (
  workspace_id uuid primary key,
  origin text not null check (origin in ('owner', 'host')),
  requested_at timestamptz not null,
  started_at timestamptz not null default now(),
  purged_at timestamptz,
  check (purged_at is null or purged_at >= started_at)
);

-- Only backcast_system reaches it (ADR 0018). RLS is on and forced with no other policy, so any
-- other role sees nothing even if granted by mistake.
alter table workspace_deletions enable row level security;
alter table workspace_deletions force row level security;
create policy system_all on workspace_deletions to backcast_system using (true) with check (true);
grant select, insert, update on workspace_deletions to backcast_system;
