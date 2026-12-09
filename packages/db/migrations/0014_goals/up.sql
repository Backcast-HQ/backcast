-- Engagements, efforts and targets (ADR 0011, amending ADR 0004). The hierarchy is
-- Client > Engagement > Effort. An effort belongs to a client and may have no engagement; efforts are
-- discovered from platform campaigns and flows, or made by hand. Targets sit on an engagement or an
-- effort, and are internal (the team's own) or client-visible.

-- Lets target_versions forbid overlapping ranges per target (uuid equality inside a gist index).
create extension if not exists btree_gist;

-- A client's (workspace, client, id) is unique, so goals tables can require their rows to share a
-- client: an effort's engagement, a link's connection and a target's owner all belong to the same
-- client as the row that points at them.
alter table connections add unique (workspace_id, client_id, id);

create table engagements (
  workspace_id uuid not null references workspaces (id) on delete cascade,
  id uuid not null,
  client_id uuid not null,
  name text not null check (length(name) between 1 and 200),
  starts_on date,
  ends_on date,
  status text not null default 'active' check (status in ('active', 'archived')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (workspace_id, id),
  unique (workspace_id, client_id, id),
  foreign key (workspace_id, client_id) references clients (workspace_id, id) on delete cascade,
  check (ends_on is null or starts_on is null or ends_on >= starts_on)
);

create table efforts (
  workspace_id uuid not null references workspaces (id) on delete cascade,
  id uuid not null,
  client_id uuid not null,
  -- Null: not assigned to an engagement yet. Discovered efforts start here.
  engagement_id uuid,
  -- Discovered efforts take the platform's name, as plain text, until a person renames them.
  name text not null check (length(name) between 1 and 500),
  name_edited boolean not null default false,
  channel text not null check (channel in (
    'paid_search', 'paid_social', 'email', 'sms', 'push', 'organic_search', 'web', 'other'
  )),
  origin text not null check (origin in ('discovered', 'manual')),
  status text not null default 'active' check (status in ('active', 'archived')),
  goal_type text check (length(goal_type) between 1 and 100),
  -- A member of this workspace; set null (only this column) when they leave.
  owner_id uuid,
  starts_on date,
  ends_on date,
  -- True once a person sets the dates; discovery then stops moving them.
  dates_edited boolean not null default false,
  budget numeric(18, 2) check (budget >= 0),
  budget_currency char(3) check (budget_currency ~ '^[A-Z]{3}$'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (workspace_id, id),
  unique (workspace_id, client_id, id),
  foreign key (workspace_id, client_id) references clients (workspace_id, id) on delete cascade,
  -- The engagement must be the same client's. With engagement_id null, nothing is checked.
  foreign key (workspace_id, client_id, engagement_id)
    references engagements (workspace_id, client_id, id) on delete set null (engagement_id),
  foreign key (workspace_id, owner_id) references memberships (workspace_id, user_id)
    on delete set null (owner_id),
  check ((budget is null) = (budget_currency is null)),
  check (ends_on is null or starts_on is null or ends_on >= starts_on)
);

-- A platform object counted by an effort. An object belongs to at most one effort, which makes
-- discovery idempotent. Links block deleting their effort: an effort with links is archived, or
-- its campaigns would come back as new efforts at the next discovery.
create table effort_links (
  workspace_id uuid not null references workspaces (id) on delete cascade,
  client_id uuid not null,
  connection_id uuid not null,
  object_type text not null check (object_type in ('ad_campaign', 'email_campaign', 'email_flow')),
  external_id text not null check (length(external_id) between 1 and 200),
  effort_id uuid not null,
  created_at timestamptz not null default now(),
  primary key (workspace_id, connection_id, object_type, external_id),
  foreign key (workspace_id, client_id, effort_id)
    references efforts (workspace_id, client_id, id) on delete restrict,
  foreign key (workspace_id, client_id, connection_id)
    references connections (workspace_id, client_id, id) on delete cascade
);
create index effort_links_effort on effort_links (workspace_id, effort_id);

create table targets (
  workspace_id uuid not null references workspaces (id) on delete cascade,
  id uuid not null,
  client_id uuid not null,
  -- Exactly one of these.
  engagement_id uuid,
  effort_id uuid,
  -- A metric key from the catalog (packages/semantic), checked by the app.
  metric_key text not null check (metric_key ~ '^[a-z][a-z0-9_]{0,63}$'),
  rule text not null check (rule in ('reach', 'stay_above', 'stay_below')),
  period text not null check (period in ('month', 'quarter', 'whole')),
  -- For revenue metrics; null means the query default (whole store, net).
  revenue_scope text check (revenue_scope in ('whole_store', 'attributed')),
  revenue_basis text check (revenue_basis in ('net', 'gross')),
  -- Internal targets never reach a client-scoped reader (ADR 0011).
  visibility text not null default 'internal' check (visibility in ('internal', 'client')),
  is_primary boolean not null default false,
  -- An engagement's target reads the whole client over the engagement's dates, or only the
  -- engagement's efforts. An effort's target always reads its own links.
  reads text check (reads in ('client', 'efforts')),
  -- Making a target client-visible is an explicit change, recorded here (ADR 0011).
  visibility_changed_at timestamptz,
  visibility_changed_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (workspace_id, id),
  foreign key (workspace_id, client_id) references clients (workspace_id, id) on delete cascade,
  foreign key (workspace_id, client_id, engagement_id)
    references engagements (workspace_id, client_id, id) on delete cascade,
  foreign key (workspace_id, client_id, effort_id)
    references efforts (workspace_id, client_id, id) on delete cascade,
  foreign key (workspace_id, visibility_changed_by) references memberships (workspace_id, user_id)
    on delete set null (visibility_changed_by),
  check ((engagement_id is null) <> (effort_id is null)),
  check ((reads is null) = (engagement_id is null))
);
-- One target per metric, period and revenue choice on each engagement or effort, and at most one
-- primary target on each.
create unique index targets_engagement on targets
  (workspace_id, engagement_id, metric_key, period, revenue_scope, revenue_basis)
  nulls not distinct where engagement_id is not null;
create unique index targets_effort on targets
  (workspace_id, effort_id, metric_key, period, revenue_scope, revenue_basis)
  nulls not distinct where effort_id is not null;
create unique index targets_engagement_primary on targets (workspace_id, engagement_id)
  where is_primary and engagement_id is not null;
create unique index targets_effort_primary on targets (workspace_id, effort_id)
  where is_primary and effort_id is not null;

-- A target's value over time. History is judged on the version in force on each day, so changing
-- a target never rewrites the past. valid_to is exclusive; null means still in force.
create table target_versions (
  workspace_id uuid not null references workspaces (id) on delete cascade,
  target_id uuid not null,
  valid_from date not null,
  valid_to date,
  value numeric(24, 6) not null,
  baseline numeric(24, 6),
  created_at timestamptz not null default now(),
  primary key (workspace_id, target_id, valid_from),
  foreign key (workspace_id, target_id) references targets (workspace_id, id) on delete cascade,
  check (valid_to is null or valid_to > valid_from),
  -- Exactly one value in force on any day: versions of a target never overlap.
  exclude using gist (
    workspace_id with =, target_id with =, daterange(valid_from, valid_to) with &&
  )
);

-- Which targets a key's queries may return: client (default) or internal as well (ADR 0011).
alter table api_keys add column target_visibility text not null default 'client'
  check (target_visibility in ('internal', 'client'));

do $$
declare t text;
begin
  foreach t in array array['engagements', 'efforts', 'effort_links', 'targets', 'target_versions']
  loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format(
      'create policy workspace_isolation on %I using (workspace_id = app_workspace_id()) '
      'with check (workspace_id = app_workspace_id())', t);
    execute format('grant select, insert, update, delete on %I to backcast_app, backcast_system', t);
  end loop;
end $$;
