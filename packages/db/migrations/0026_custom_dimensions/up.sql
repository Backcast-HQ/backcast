-- Custom dimensions (ADR 0014): a brand's own fields, made of ordered if/then rules over its
-- campaigns, with a fallback. A row with no brand is a workspace template: every brand without a
-- field of the same key uses it, and a brand's own field of that key overrides it. The rules'
-- shape is checked by the Zod schema in @backcast/core before they're written; the database only
-- checks that they're a list.
create table custom_dimensions (
  workspace_id uuid not null references workspaces (id) on delete cascade,
  id uuid not null unique,
  brand_id uuid,
  key text not null check (
    key ~ '^[a-z][a-z0-9_]{0,62}$'
    and key not in ('campaign_name', 'campaign_type', 'platform', 'account_name')
  ),
  label text not null check (length(label) between 1 and 100 and label = btrim(label)),
  rules jsonb not null default '[]' check (jsonb_typeof(rules) = 'array'),
  -- What a campaign no rule matches gets; null leaves it empty ("(not set)").
  fallback jsonb check (fallback is null or jsonb_typeof(fallback) = 'object'),
  enabled boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (workspace_id, id),
  -- One field per key per brand, and one template per key per workspace.
  unique nulls not distinct (workspace_id, brand_id, key),
  foreign key (workspace_id, brand_id) references brands (workspace_id, id) on delete cascade
);

alter table custom_dimensions enable row level security;
alter table custom_dimensions force row level security;
create policy workspace_isolation on custom_dimensions
  using (workspace_id = app_workspace_id())
  with check (workspace_id = app_workspace_id());

grant select, insert, update, delete on custom_dimensions to backcast_app;
