-- ADR 0012: the client is a brand. Renames the table, every client_id column and the constraints
-- and indexes named after them, and rewrites the stored values that named the audience: a target
-- shown beyond the team is `shared`, and an engagement target that reads the whole brand is `brand`.
-- Row level security, grants and foreign keys follow the renamed objects on their own.

alter table clients rename to brands;
alter table brands rename constraint clients_pkey to brands_pkey;
alter table brands rename constraint clients_id_key to brands_id_key;
alter table brands rename constraint clients_name_check to brands_name_check;
alter table brands rename constraint clients_reporting_currency_check to brands_reporting_currency_check;
alter table brands rename constraint clients_reporting_time_zone_check to brands_reporting_time_zone_check;
alter table brands rename constraint clients_workspace_id_fkey to brands_workspace_id_fkey;

alter table connections rename column client_id to brand_id;
alter table connections rename constraint connections_workspace_id_client_id_fkey
  to connections_workspace_id_brand_id_fkey;
alter table connections rename constraint connections_workspace_id_client_id_id_key
  to connections_workspace_id_brand_id_id_key;
alter table connections rename constraint connections_workspace_id_client_id_provider_external_accoun_key
  to connections_workspace_id_brand_id_provider_external_accoun_key;

alter table api_keys rename column client_id to brand_id;
alter table api_keys rename constraint api_keys_workspace_id_client_id_fkey
  to api_keys_workspace_id_brand_id_fkey;

alter table engagements rename column client_id to brand_id;
alter table engagements rename constraint engagements_workspace_id_client_id_fkey
  to engagements_workspace_id_brand_id_fkey;
alter table engagements rename constraint engagements_workspace_id_client_id_id_key
  to engagements_workspace_id_brand_id_id_key;

alter table efforts rename column client_id to brand_id;
alter table efforts rename constraint efforts_workspace_id_client_id_fkey
  to efforts_workspace_id_brand_id_fkey;
alter table efforts rename constraint efforts_workspace_id_client_id_id_key
  to efforts_workspace_id_brand_id_id_key;
alter table efforts rename constraint efforts_workspace_id_client_id_engagement_id_fkey
  to efforts_workspace_id_brand_id_engagement_id_fkey;

alter table effort_links rename column client_id to brand_id;
alter table effort_links rename constraint effort_links_workspace_id_client_id_effort_id_fkey
  to effort_links_workspace_id_brand_id_effort_id_fkey;
alter table effort_links rename constraint effort_links_workspace_id_client_id_connection_id_fkey
  to effort_links_workspace_id_brand_id_connection_id_fkey;

alter table targets rename column client_id to brand_id;
alter table targets rename constraint targets_workspace_id_client_id_fkey
  to targets_workspace_id_brand_id_fkey;
alter table targets rename constraint targets_workspace_id_client_id_engagement_id_fkey
  to targets_workspace_id_brand_id_engagement_id_fkey;
alter table targets rename constraint targets_workspace_id_client_id_effort_id_fkey
  to targets_workspace_id_brand_id_effort_id_fkey;

alter table query_logs rename column client_id to brand_id;

-- The audience: `client` becomes `shared`; reading the whole client becomes reading the brand.
alter table targets drop constraint targets_visibility_check;
update targets set visibility = 'shared' where visibility = 'client';
alter table targets add constraint targets_visibility_check
  check (visibility in ('internal', 'shared'));

alter table targets drop constraint targets_reads_check;
update targets set reads = 'brand' where reads = 'client';
alter table targets add constraint targets_reads_check check (reads in ('brand', 'efforts'));

alter table api_keys drop constraint api_keys_target_visibility_check;
update api_keys set target_visibility = 'shared' where target_visibility = 'client';
alter table api_keys alter column target_visibility set default 'shared';
alter table api_keys add constraint api_keys_target_visibility_check
  check (target_visibility in ('internal', 'shared'));
