-- Blends (ADR 0042, step 2): the only way two sources' numbers become one, and only when a person
-- builds or accepts one. Nothing reads these tables yet; the semantic layer and the API do from
-- step 3, behind BACKCAST_SOURCED_METRICS.
--
-- A blend is a team's named sum, or ratio of sums, over sourced inputs (`spend@meta-ads`). Its
-- definition's shape is checked by the Zod schema in @backcast/core before it's written; the
-- database only checks that it's an object. A row with no brand is a workspace template, which
-- brands copy (a brand's copy is its own), as custom fields' templates are (ADR 0014).
create table blends (
  workspace_id uuid not null references workspaces (id) on delete cascade,
  id uuid not null unique,
  brand_id uuid,
  -- Asked for as `blend.<key>`: the same grammar as a custom field's key.
  key text not null check (key ~ '^[a-z][a-z0-9_]{0,62}$'),
  label text not null check (length(label) between 1 and 100 and label = btrim(label)),
  direction text not null check (direction in ('up', 'down', 'neutral')),
  definition jsonb not null check (jsonb_typeof(definition) = 'object'),
  -- The ready-made blend it was accepted from, for the record only.
  template_key text check (template_key is null or template_key ~ '^[a-z0-9][a-z0-9-]{0,62}$'),
  -- Archived blends leave the pickers, and whatever reads them keeps working.
  archived_at timestamptz,
  created_by uuid,
  updated_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (workspace_id, id),
  -- One blend per key per brand, and one template per key per workspace.
  unique nulls not distinct (workspace_id, brand_id, key),
  foreign key (workspace_id, brand_id) references brands (workspace_id, id) on delete cascade,
  foreign key (workspace_id, created_by) references memberships (workspace_id, user_id)
    on delete set null (created_by),
  foreign key (workspace_id, updated_by) references memberships (workspace_id, user_id)
    on delete set null (updated_by)
);

-- A blend's change log: who, when, and what changed. A blend applies its current definition to
-- every date, so the log is the only record of what it used to be. It goes with its blend.
create table blend_changes (
  workspace_id uuid not null references workspaces (id) on delete cascade,
  id uuid not null unique,
  blend_id uuid not null,
  action text not null check (action in ('created', 'edited', 'archived', 'restored')),
  -- A BlendChangeDetail from @backcast/core, whose action matches the column.
  detail jsonb not null check (jsonb_typeof(detail) = 'object' and detail ->> 'action' = action),
  changed_by uuid,
  changed_at timestamptz not null default now(),
  primary key (workspace_id, id),
  foreign key (workspace_id, blend_id) references blends (workspace_id, id) on delete cascade,
  foreign key (workspace_id, changed_by) references memberships (workspace_id, user_id)
    on delete set null (changed_by)
);

create index blend_changes_blend on blend_changes (workspace_id, blend_id, changed_at desc);

-- Ready-made blends Backcast offers a brand (ADR 0042, Decision 5), with the parts the brand has,
-- at brand setup and by the migration. Off until a person accepts: accepting makes an ordinary
-- blend of the brand. A decline is kept, so the offer isn't made again unless the brand gains a
-- source it reads. One offer per brand per blend key.
create table blend_offers (
  workspace_id uuid not null references workspaces (id) on delete cascade,
  id uuid not null unique,
  brand_id uuid not null,
  -- The template in code it comes from; null for one the migration built from an old metric's
  -- parts (cost per lead and cost per new customer have no template yet).
  template_key text check (template_key is null or template_key ~ '^[a-z0-9][a-z0-9-]{0,62}$'),
  origin text not null check (origin in ('setup', 'migration')),
  -- The blend it would make: a BlendInput from @backcast/core (key, label, direction, definition).
  key text not null check (key ~ '^[a-z][a-z0-9_]{0,62}$'),
  blend jsonb not null check (jsonb_typeof(blend) = 'object' and blend ->> 'key' = key),
  status text not null default 'open' check (status in ('open', 'accepted', 'declined')),
  offered_at timestamptz not null default now(),
  decided_by uuid,
  decided_at timestamptz,
  -- The blend accepting made; set null if the team deletes it later.
  blend_id uuid,
  primary key (workspace_id, id),
  unique (workspace_id, brand_id, key),
  -- An open offer is undecided, and a decided one has its time.
  constraint blend_offers_decided check ((status = 'open') = (decided_at is null)),
  constraint blend_offers_blend check (status = 'accepted' or blend_id is null),
  foreign key (workspace_id, brand_id) references brands (workspace_id, id) on delete cascade,
  foreign key (workspace_id, decided_by) references memberships (workspace_id, user_id)
    on delete set null (decided_by),
  foreign key (workspace_id, blend_id) references blends (workspace_id, id)
    on delete set null (blend_id)
);

alter table blends enable row level security;
alter table blends force row level security;
create policy workspace_isolation on blends
  using (workspace_id = app_workspace_id())
  with check (workspace_id = app_workspace_id());
create policy system_all on blends to backcast_system using (true) with check (true);

alter table blend_changes enable row level security;
alter table blend_changes force row level security;
create policy workspace_isolation on blend_changes
  using (workspace_id = app_workspace_id())
  with check (workspace_id = app_workspace_id());
create policy system_all on blend_changes to backcast_system using (true) with check (true);

alter table blend_offers enable row level security;
alter table blend_offers force row level security;
create policy workspace_isolation on blend_offers
  using (workspace_id = app_workspace_id())
  with check (workspace_id = app_workspace_id());
create policy system_all on blend_offers to backcast_system using (true) with check (true);

grant select, insert, update, delete on blends, blend_changes, blend_offers to backcast_app;
-- The migration job of ADR 0042 (step 9) offers blends to every brand as the system.
grant select, insert, update on blend_offers to backcast_system;
grant select on blends to backcast_system;
