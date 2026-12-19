-- A brand's notes (ADR 0053, section 2): text a person pins to a day, or a run of days such as a
-- sale, shown as a flag on every chart of the brand, or only on charts of one connection (or one
-- of its campaigns) when it's scoped to one. Internal by default: a note marked shared is shown to
-- anyone the brand reports to, as a shared target is (ADR 0011), and the semantic layer decides
-- which a reader gets. Notes are data, never instructions to the assistant.
--
-- A deleted note stays, marked deleted, so its change log keeps what it said. A note scoped to a
-- connection goes when the connection does, as the connection's data does.
create table brand_notes (
  workspace_id uuid not null references workspaces (id) on delete cascade,
  id uuid not null unique,
  brand_id uuid not null,
  -- The day in the brand's reporting zone, and the last day of a run of days (inclusive).
  starts_on date not null,
  ends_on date check (ends_on is null or (ends_on > starts_on and ends_on - starts_on <= 366)),
  body text not null check (length(body) between 1 and 500 and body = btrim(body)),
  shared boolean not null default false,
  connection_id uuid,
  -- A campaign of the scoped connection, by the platform's id, as wh.ad_campaigns keys it.
  campaign_id text check (campaign_id is null or length(campaign_id) between 1 and 200),
  created_by uuid,
  updated_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  primary key (workspace_id, id),
  check (campaign_id is null or connection_id is not null),
  foreign key (workspace_id, brand_id) references brands (workspace_id, id) on delete cascade,
  -- Only one of the brand's own connections.
  foreign key (workspace_id, brand_id, connection_id)
    references connections (workspace_id, brand_id, id) on delete cascade,
  foreign key (workspace_id, created_by) references memberships (workspace_id, user_id)
    on delete set null (created_by),
  foreign key (workspace_id, updated_by) references memberships (workspace_id, user_id)
    on delete set null (updated_by)
);

create index brand_notes_days on brand_notes (workspace_id, brand_id, starts_on);

-- A note's change log: who, when, and what it said before and after.
create table brand_note_changes (
  workspace_id uuid not null references workspaces (id) on delete cascade,
  id uuid not null unique,
  note_id uuid not null,
  action text not null check (action in ('created', 'edited', 'deleted')),
  -- A NoteChangeDetail from @backcast/core, whose action matches the column.
  detail jsonb not null check (jsonb_typeof(detail) = 'object' and detail ->> 'action' = action),
  changed_by uuid,
  changed_at timestamptz not null default now(),
  primary key (workspace_id, id),
  foreign key (workspace_id, note_id) references brand_notes (workspace_id, id) on delete cascade,
  foreign key (workspace_id, changed_by) references memberships (workspace_id, user_id)
    on delete set null (changed_by)
);

create index brand_note_changes_note on brand_note_changes (workspace_id, note_id, changed_at);

alter table brand_notes enable row level security;
alter table brand_notes force row level security;
create policy workspace_isolation on brand_notes
  using (workspace_id = app_workspace_id())
  with check (workspace_id = app_workspace_id());
create policy system_all on brand_notes to backcast_system using (true) with check (true);

alter table brand_note_changes enable row level security;
alter table brand_note_changes force row level security;
create policy workspace_isolation on brand_note_changes
  using (workspace_id = app_workspace_id())
  with check (workspace_id = app_workspace_id());
create policy system_all on brand_note_changes to backcast_system using (true) with check (true);

-- The app marks a note deleted rather than deleting it; a brand's delete cascades.
grant select, insert, update, delete on brand_notes, brand_note_changes to backcast_app;
