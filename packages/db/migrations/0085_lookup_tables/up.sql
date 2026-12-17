-- Lookup tables (ADR 0043, step 3): names for one source's dimension's values, such as GA4's form
-- ids. Nothing reads these tables yet; the semantic layer does from step 4, behind
-- BACKCAST_LOOKUP_TABLES.
--
-- A lookup belongs to one source and one of its dimensions, and never joins or adds across
-- sources. Its key shares the brand's custom dimension keys. A row with no brand is a workspace
-- template, which applies to every brand with its source and no lookup of its key, as custom
-- fields' templates do (ADR 0014).
create table lookup_tables (
  workspace_id uuid not null references workspaces (id) on delete cascade,
  id uuid not null unique,
  brand_id uuid,
  -- Grouped and filtered by, like a custom field: the same grammar.
  key text not null check (key ~ '^[a-z][a-z0-9_]{0,62}$'),
  label text not null check (length(label) between 1 and 100 and label = btrim(label)),
  -- A provider (`ga4`), or `connection:<id>` for a generic connector.
  source text not null check (
    source ~ '^[a-z][a-z0-9-]{0,39}$'
    or source ~ '^connection:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  ),
  -- A built-in dimension of the source, checked by @backcast/core: never platform or connection.
  dimension text not null check (
    dimension ~ '^[a-z][a-z0-9_.]{0,62}$' and dimension not in ('platform', 'connection')
  ),
  -- A LookupFallback from @backcast/core: raw (the default), fixed, or none.
  fallback jsonb not null default '{"kind":"raw"}'
    check (jsonb_typeof(fallback) = 'object' and fallback ->> 'kind' in ('raw', 'fixed', 'none')),
  -- Archived lookups still answer queries and leave the pickers.
  archived_at timestamptz,
  created_by uuid,
  updated_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (workspace_id, id),
  -- One lookup per key per brand, and one template per key per workspace.
  unique nulls not distinct (workspace_id, brand_id, key),
  foreign key (workspace_id, brand_id) references brands (workspace_id, id) on delete cascade,
  foreign key (workspace_id, created_by) references memberships (workspace_id, user_id)
    on delete set null (created_by),
  foreign key (workspace_id, updated_by) references memberships (workspace_id, user_id)
    on delete set null (updated_by)
);

-- A lookup's entries: the key as saved (trimmed), what matching compares (trimmed and lowercased,
-- as every rule comparison ignores case), and the name. Each key once, ignoring case.
create table lookup_entries (
  workspace_id uuid not null references workspaces (id) on delete cascade,
  lookup_table_id uuid not null,
  key text not null check (length(key) between 1 and 500 and key = btrim(key)),
  -- Set by @backcast/core's matchKey, whose lowercasing is JavaScript's, not the collation's.
  match_key text not null check (length(match_key) between 1 and 500),
  value text not null check (length(value) between 1 and 200 and value = btrim(value)),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (workspace_id, lookup_table_id, match_key),
  foreign key (workspace_id, lookup_table_id) references lookup_tables (workspace_id, id)
    on delete cascade
);

-- A lookup's change log, as blends keep theirs (ADR 0042): who, when and what changed. A lookup
-- applies its current entries to every date, so the log is the only record of what it was.
create table lookup_changes (
  workspace_id uuid not null references workspaces (id) on delete cascade,
  id uuid not null unique,
  lookup_table_id uuid not null,
  action text not null check (action in ('created', 'edited', 'imported', 'archived', 'restored')),
  -- A LookupChangeDetail from @backcast/core, whose action matches the column.
  detail jsonb not null check (jsonb_typeof(detail) = 'object' and detail ->> 'action' = action),
  changed_by uuid,
  changed_at timestamptz not null default now(),
  primary key (workspace_id, id),
  foreign key (workspace_id, lookup_table_id) references lookup_tables (workspace_id, id)
    on delete cascade,
  foreign key (workspace_id, changed_by) references memberships (workspace_id, user_id)
    on delete set null (changed_by)
);

create index lookup_changes_lookup on lookup_changes (workspace_id, lookup_table_id, changed_at desc);

alter table lookup_tables enable row level security;
alter table lookup_tables force row level security;
create policy workspace_isolation on lookup_tables
  using (workspace_id = app_workspace_id())
  with check (workspace_id = app_workspace_id());
create policy system_all on lookup_tables to backcast_system using (true) with check (true);

alter table lookup_entries enable row level security;
alter table lookup_entries force row level security;
create policy workspace_isolation on lookup_entries
  using (workspace_id = app_workspace_id())
  with check (workspace_id = app_workspace_id());
create policy system_all on lookup_entries to backcast_system using (true) with check (true);

alter table lookup_changes enable row level security;
alter table lookup_changes force row level security;
create policy workspace_isolation on lookup_changes
  using (workspace_id = app_workspace_id())
  with check (workspace_id = app_workspace_id());
create policy system_all on lookup_changes to backcast_system using (true) with check (true);

grant select, insert, update, delete on lookup_tables, lookup_entries, lookup_changes to backcast_app;
