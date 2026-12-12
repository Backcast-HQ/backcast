-- Which Google Ads conversion actions count as a brand's ad leads (ADR 0032), beside its purchase
-- actions (0029). Meta's and LinkedIn's lead form actions count by rule; Google's per-action counts
-- include secondary actions, so a rule by category could count one lead twice, and the brand
-- chooses instead. One row per action, keyed by the connection that lands it. None means Google
-- adds no ad leads. The connection must be the brand's own, and removing it removes its choices.
create table brand_lead_actions (
  workspace_id uuid not null,
  brand_id uuid not null,
  connection_id uuid not null,
  -- wh.ad_conversion_actions.action_id: Google's resource name.
  action_id text not null check (length(action_id) between 1 and 300),
  created_at timestamptz not null default now(),
  primary key (workspace_id, brand_id, connection_id, action_id),
  foreign key (workspace_id, brand_id) references brands (workspace_id, id) on delete cascade,
  foreign key (workspace_id, brand_id, connection_id)
    references connections (workspace_id, brand_id, id) on delete cascade
);

alter table brand_lead_actions enable row level security;
alter table brand_lead_actions force row level security;
create policy workspace_isolation on brand_lead_actions
  using (workspace_id = app_workspace_id())
  with check (workspace_id = app_workspace_id());
create policy system_all on brand_lead_actions to backcast_system using (true) with check (true);

grant select, insert, update, delete on brand_lead_actions to backcast_app, backcast_system;
