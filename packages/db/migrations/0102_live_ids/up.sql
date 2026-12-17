-- Restating a record stream against its live ids (ADR 0041). A listing stages every id the
-- platform still has, a batch at a time; the warehouse compares it with the groups it holds and
-- deletes the missing ones, or holds the pass for a person to release.

-- One listing of a connection's stream. held_reason is set when its pass was held; a held listing
-- keeps its staged ids until it's released, replaced by the stream's next listing, or 7 days old.
create table raw.live_id_listings (
  workspace_id uuid not null,
  id uuid not null default gen_random_uuid(),
  connection_id uuid not null,
  stream text not null check (length(stream) between 1 and 100),
  started_at timestamptz not null default now(),
  held_reason text check (length(held_reason) between 1 and 1000),
  released_by uuid references users (id) on delete set null,
  released_at timestamptz,
  primary key (id),
  unique (workspace_id, id),
  foreign key (workspace_id, connection_id)
    references connections (workspace_id, id) on delete cascade,
  -- Only a held listing can be released.
  constraint live_id_listings_release check (released_at is null or held_reason is not null)
);
create index live_id_listings_stream on raw.live_id_listings (connection_id, stream, started_at);
-- The daily sweep reads listings by age.
create index live_id_listings_started_at on raw.live_id_listings (started_at);

-- A listing's staged ids. Unlogged: scratch, cheap to write, and a crash that empties it also
-- killed the listing it belonged to. Pagination can repeat an id, so inserts ignore conflicts.
create unlogged table raw.live_ids (
  workspace_id uuid not null,
  listing_id uuid not null,
  id text not null check (octet_length(id) between 1 and 1000),
  primary key (listing_id, id),
  foreign key (workspace_id, listing_id)
    references raw.live_id_listings (workspace_id, id) on delete cascade
);

alter table raw.live_id_listings enable row level security;
alter table raw.live_id_listings force row level security;
create policy workspace_isolation on raw.live_id_listings
  using (workspace_id = app_workspace_id())
  with check (workspace_id = app_workspace_id());
create policy system_all on raw.live_id_listings to backcast_system using (true) with check (true);

alter table raw.live_ids enable row level security;
alter table raw.live_ids force row level security;
create policy workspace_isolation on raw.live_ids
  using (workspace_id = app_workspace_id())
  with check (workspace_id = app_workspace_id());
create policy system_all on raw.live_ids to backcast_system using (true) with check (true);

grant select, insert, update, delete on raw.live_id_listings to backcast_app, backcast_system;
grant select, insert, delete on raw.live_ids to backcast_app, backcast_system;

-- When each stream's last listing finished (compared or held) and started, and why its last pass
-- was held: cleared by the next pass that isn't.
alter table sync_state
  add column live_ids_at timestamptz,
  add column live_ids_tried_at timestamptz,
  add column live_ids_held text check (length(live_ids_held) between 1 and 1000);
