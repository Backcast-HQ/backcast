-- Invitations to a workspace. Owners and admins make one for an email address and a role; the
-- link carries a token, and only a SHA-256 of it is stored. The link is shown once, when made.
-- Accepting happens before the person is a member, so the token is looked up as backcast_system.
create table invitations (
  workspace_id uuid not null references workspaces (id) on delete cascade,
  id uuid not null,
  email text not null check (email = lower(email) and length(email) between 3 and 320),
  -- Owners are made by an owner changing a member's role, never by invitation.
  role text not null check (role in ('admin', 'member')),
  -- SHA-256 of the token, hex. The token has 256 random bits, so a slow hash adds nothing.
  token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  -- Who made it: a member of this workspace. Leaving the workspace keeps it, unattributed.
  invited_by uuid,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  accepted_at timestamptz,
  accepted_by uuid references users (id) on delete set null,
  revoked_at timestamptz,
  primary key (workspace_id, id),
  unique (id),
  foreign key (workspace_id, invited_by) references memberships (workspace_id, user_id)
    on delete set null (invited_by),
  check (accepted_at is null or revoked_at is null)
);
-- One open invitation per address per workspace: inviting again replaces the old one.
create unique index invitations_open_email on invitations (workspace_id, email)
  where accepted_at is null and revoked_at is null;

alter table invitations enable row level security;
alter table invitations force row level security;
create policy workspace_isolation on invitations
  using (workspace_id = app_workspace_id())
  with check (workspace_id = app_workspace_id());

grant select, insert, update on invitations to backcast_app;
grant select, insert, update, delete on invitations to backcast_system;

-- Members of a workspace can see each other's name and email, inside that workspace only.
create policy workspace_members on users for select
  using (exists (
    select 1 from memberships m where m.user_id = users.id and m.workspace_id = app_workspace_id()
  ));
