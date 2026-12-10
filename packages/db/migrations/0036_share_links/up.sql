-- Read-only share links (ADR 0020). A link opens one shareable view of one brand, with no sign-in,
-- for anyone the team reports to. Its token is `<link_id>_<secret>`: the link id is public and finds
-- the row before the workspace is known, and a SHA-256 of the secret checks it. Opening one is
-- looked up as backcast_system.
create table share_links (
  workspace_id uuid not null references workspaces (id) on delete cascade,
  -- Public, unique everywhere: it's looked up before any workspace is set.
  link_id text not null unique check (link_id ~ '^[a-z0-9]{16}$'),
  brand_id uuid not null,
  -- The shareable view: a kind, the id it names, and the controls saved with it. A new kind adds a
  -- value here; `controls` is checked by the app when a link is made and every time it opens.
  view_kind text not null check (view_kind in ('brand_report', 'brand_overview')),
  view_id uuid not null,
  controls jsonb not null default '{}' check (jsonb_typeof(controls) = 'object'),
  label text check (label is null or length(label) between 1 and 80),
  -- SHA-256 of the secret, hex. The secret has 256 random bits, so a slow hash adds nothing.
  secret_hash text not null check (secret_hash ~ '^[0-9a-f]{64}$'),
  -- The whole token, sealed with the workspace's data key (the vault, ADR 0006), so the team can
  -- copy a live link again. Opening a link never reads it. Never log it or send it anywhere but to
  -- a member allowed to copy that link.
  token_sealed text not null,
  -- Who made it: a member of this workspace. Leaving the workspace keeps the link, unattributed.
  created_by uuid,
  created_at timestamptz not null default now(),
  expires_at timestamptz,
  revoked_at timestamptz,
  view_count integer not null default 0 check (view_count >= 0),
  last_viewed_at timestamptz,
  primary key (workspace_id, link_id),
  foreign key (workspace_id, brand_id) references brands (workspace_id, id) on delete cascade,
  foreign key (workspace_id, created_by) references memberships (workspace_id, user_id)
    on delete set null (created_by),
  -- A brand's own views name the brand itself.
  constraint share_links_brand_view
    check (view_kind not in ('brand_report', 'brand_overview') or view_id = brand_id)
);
create index share_links_view on share_links (workspace_id, brand_id, view_kind, view_id);

alter table share_links enable row level security;
alter table share_links force row level security;
create policy workspace_isolation on share_links
  using (workspace_id = app_workspace_id())
  with check (workspace_id = app_workspace_id());
create policy system_all on share_links to backcast_system using (true) with check (true);

-- Links are revoked, never deleted, so the list keeps who had access and until when. The system
-- role only finds them; the view count is written inside the workspace, as the app.
grant select, insert, update on share_links to backcast_app;
grant select on share_links to backcast_system;
