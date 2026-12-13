-- Draft and publish (ADR 0019, amended 2026-12-10). reports.name and reports.definition become the
-- draft the builder edits; report_versions keeps every save and every publish, and
-- reports.published_version names the version readers see (null until the first publish).
alter table reports add column published_version integer check (published_version > 0);

create table report_versions (
  workspace_id uuid not null references workspaces (id) on delete cascade,
  id uuid not null unique,
  report_id uuid not null,
  -- The version number for a publish; null for a save of the draft.
  version integer check (version > 0),
  name text not null check (length(name) between 1 and 120 and name = btrim(name)),
  definition jsonb not null check (jsonb_typeof(definition) = 'object'),
  saved_by uuid,
  saved_at timestamptz not null default now(),
  -- The entry a restore copied; set null when that entry is pruned.
  restored_from uuid,
  primary key (workspace_id, id),
  foreign key (workspace_id, report_id) references reports (workspace_id, id) on delete cascade,
  foreign key (workspace_id, saved_by) references memberships (workspace_id, user_id)
    on delete set null (saved_by),
  foreign key (workspace_id, restored_from) references report_versions (workspace_id, id)
    on delete set null (restored_from)
);

create unique index report_versions_version on report_versions (workspace_id, report_id, version)
  where version is not null;
create index report_versions_report on report_versions (workspace_id, report_id, saved_at desc);

alter table report_versions enable row level security;
alter table report_versions force row level security;
create policy workspace_isolation on report_versions
  using (workspace_id = app_workspace_id())
  with check (workspace_id = app_workspace_id());
create policy system_all on report_versions to backcast_system using (true) with check (true);

grant select, insert, update, delete on report_versions to backcast_app;
-- A shared view (ADR 0020) reads a report's published version for someone outside the workspace.
grant select on report_versions to backcast_system;

-- What readers see today is what they see after: every report is published as version 1.
insert into report_versions (workspace_id, id, report_id, version, name, definition, saved_by, saved_at)
select workspace_id, gen_random_uuid(), id, 1, name, definition, updated_by, updated_at
from reports;
update reports set published_version = 1;
