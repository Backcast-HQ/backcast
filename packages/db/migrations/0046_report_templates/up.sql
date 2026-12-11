-- Saved report templates (ADR 0019, "Saved templates"): a page (one tab) or a whole report a member
-- saved inside this workspace, with a name and what it's for, offered beside the built-in starters
-- when a report or a tab is made. Making something from one copies its definition, so changing or
-- deleting a template never changes a report. `definition` is a whole ReportDefinition, checked by
-- @backcast/reporting before it's written; a page's has exactly one tab, with the controls it uses.
create table report_templates (
  workspace_id uuid not null references workspaces (id) on delete cascade,
  id uuid not null unique,
  kind text not null check (kind in ('report', 'tab')),
  name text not null check (length(name) between 1 and 120 and name = btrim(name)),
  -- "What it's for": shown under the name in the pickers. Empty when not given.
  purpose text not null default '' check (length(purpose) <= 500 and purpose = btrim(purpose)),
  definition jsonb not null check (jsonb_typeof(definition) = 'object'),
  created_by uuid,
  updated_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (workspace_id, id),
  foreign key (workspace_id, created_by) references memberships (workspace_id, user_id)
    on delete set null (created_by),
  foreign key (workspace_id, updated_by) references memberships (workspace_id, user_id)
    on delete set null (updated_by)
);

create index report_templates_name on report_templates (workspace_id, kind, name);

alter table report_templates enable row level security;
alter table report_templates force row level security;
create policy workspace_isolation on report_templates
  using (workspace_id = app_workspace_id())
  with check (workspace_id = app_workspace_id());
create policy system_all on report_templates to backcast_system using (true) with check (true);

grant select, insert, update, delete on report_templates to backcast_app;
