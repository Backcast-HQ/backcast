-- Which ad platform conversion actions count as a brand's purchases (ADR 0014): attributed orders
-- and revenue. One row per action, keyed by the connection that lands it, since an action id is
-- only unique within its account (Meta's types repeat across accounts). None means the brand
-- hasn't chosen, and the default rule applies. The connection must be the brand's own, and
-- removing it removes its choices.
create table brand_purchase_actions (
  workspace_id uuid not null,
  brand_id uuid not null,
  connection_id uuid not null,
  -- wh.ad_conversion_actions.action_id: Google's resource name, Meta's action type.
  action_id text not null check (length(action_id) between 1 and 300),
  created_at timestamptz not null default now(),
  primary key (workspace_id, brand_id, connection_id, action_id),
  foreign key (workspace_id, brand_id) references brands (workspace_id, id) on delete cascade,
  foreign key (workspace_id, brand_id, connection_id)
    references connections (workspace_id, brand_id, id) on delete cascade
);

alter table brand_purchase_actions enable row level security;
alter table brand_purchase_actions force row level security;
create policy workspace_isolation on brand_purchase_actions
  using (workspace_id = app_workspace_id())
  with check (workspace_id = app_workspace_id());

grant select, insert, update, delete on brand_purchase_actions to backcast_app, backcast_system;
