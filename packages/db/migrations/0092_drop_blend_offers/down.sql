-- Back to 0091: the offers table (0079, with 0084's columns) and the record of brands moved to
-- sources (0084), empty. What they held isn't brought back.
create table blend_offers (
  workspace_id uuid not null references workspaces (id) on delete cascade,
  id uuid not null unique,
  brand_id uuid not null,
  template_key text check (template_key is null or template_key ~ '^[a-z0-9][a-z0-9-]{0,62}$'),
  origin text not null check (origin in ('setup', 'migration')),
  key text not null check (key ~ '^[a-z][a-z0-9_]{0,62}$'),
  blend jsonb not null check (jsonb_typeof(blend) = 'object' and blend ->> 'key' = key),
  status text not null default 'open' check (status in ('open', 'accepted', 'declined')),
  offered_at timestamptz not null default now(),
  decided_by uuid,
  decided_at timestamptz,
  blend_id uuid,
  replaces jsonb check (replaces is null or jsonb_typeof(replaces) = 'object'),
  previous jsonb check (previous is null or jsonb_typeof(previous) = 'object'),
  primary key (workspace_id, id),
  unique (workspace_id, brand_id, key),
  constraint blend_offers_decided check ((status = 'open') = (decided_at is null)),
  constraint blend_offers_blend check (status = 'accepted' or blend_id is null),
  foreign key (workspace_id, brand_id) references brands (workspace_id, id) on delete cascade,
  foreign key (workspace_id, decided_by) references memberships (workspace_id, user_id)
    on delete set null (decided_by),
  foreign key (workspace_id, blend_id) references blends (workspace_id, id)
    on delete set null (blend_id)
);

alter table blend_offers enable row level security;
alter table blend_offers force row level security;
create policy workspace_isolation on blend_offers
  using (workspace_id = app_workspace_id())
  with check (workspace_id = app_workspace_id());
create policy system_all on blend_offers to backcast_system using (true) with check (true);
grant select, insert, update, delete on blend_offers to backcast_app;
grant select, insert, update on blend_offers to backcast_system;

create table source_migrations (
  workspace_id uuid not null references workspaces (id) on delete cascade,
  brand_id uuid not null,
  migrated_at timestamptz not null default now(),
  summary jsonb not null check (jsonb_typeof(summary) = 'object'),
  primary key (workspace_id, brand_id),
  foreign key (workspace_id, brand_id) references brands (workspace_id, id) on delete cascade
);

alter table source_migrations enable row level security;
alter table source_migrations force row level security;
create policy workspace_isolation on source_migrations
  using (workspace_id = app_workspace_id())
  with check (workspace_id = app_workspace_id());
create policy system_all on source_migrations to backcast_system using (true) with check (true);
grant select, insert, update, delete on source_migrations to backcast_app;
