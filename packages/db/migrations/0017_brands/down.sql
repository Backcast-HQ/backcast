-- Undoes 0017: brands are clients again, and the audience values go back to `client`.

alter table api_keys drop constraint api_keys_target_visibility_check;
update api_keys set target_visibility = 'client' where target_visibility = 'shared';
alter table api_keys alter column target_visibility set default 'client';
alter table api_keys add constraint api_keys_target_visibility_check
  check (target_visibility in ('internal', 'client'));

alter table targets drop constraint targets_reads_check;
update targets set reads = 'client' where reads = 'brand';
alter table targets add constraint targets_reads_check check (reads in ('client', 'efforts'));

alter table targets drop constraint targets_visibility_check;
update targets set visibility = 'client' where visibility = 'shared';
alter table targets add constraint targets_visibility_check
  check (visibility in ('internal', 'client'));

alter table query_logs rename column brand_id to client_id;
alter table targets rename constraint targets_workspace_id_brand_id_effort_id_fkey
  to targets_workspace_id_client_id_effort_id_fkey;
alter table targets rename constraint targets_workspace_id_brand_id_engagement_id_fkey
  to targets_workspace_id_client_id_engagement_id_fkey;
alter table targets rename constraint targets_workspace_id_brand_id_fkey
  to targets_workspace_id_client_id_fkey;
alter table targets rename column brand_id to client_id;
alter table effort_links rename constraint effort_links_workspace_id_brand_id_connection_id_fkey
  to effort_links_workspace_id_client_id_connection_id_fkey;
alter table effort_links rename constraint effort_links_workspace_id_brand_id_effort_id_fkey
  to effort_links_workspace_id_client_id_effort_id_fkey;
alter table effort_links rename column brand_id to client_id;
alter table efforts rename constraint efforts_workspace_id_brand_id_engagement_id_fkey
  to efforts_workspace_id_client_id_engagement_id_fkey;
alter table efforts rename constraint efforts_workspace_id_brand_id_id_key
  to efforts_workspace_id_client_id_id_key;
alter table efforts rename constraint efforts_workspace_id_brand_id_fkey
  to efforts_workspace_id_client_id_fkey;
alter table efforts rename column brand_id to client_id;
alter table engagements rename constraint engagements_workspace_id_brand_id_id_key
  to engagements_workspace_id_client_id_id_key;
alter table engagements rename constraint engagements_workspace_id_brand_id_fkey
  to engagements_workspace_id_client_id_fkey;
alter table engagements rename column brand_id to client_id;
alter table api_keys rename constraint api_keys_workspace_id_brand_id_fkey
  to api_keys_workspace_id_client_id_fkey;
alter table api_keys rename column brand_id to client_id;
alter table connections rename constraint connections_workspace_id_brand_id_provider_external_accoun_key
  to connections_workspace_id_client_id_provider_external_accoun_key;
alter table connections rename constraint connections_workspace_id_brand_id_id_key
  to connections_workspace_id_client_id_id_key;
alter table connections rename constraint connections_workspace_id_brand_id_fkey
  to connections_workspace_id_client_id_fkey;
alter table connections rename column brand_id to client_id;
alter table brands rename constraint brands_workspace_id_fkey
  to clients_workspace_id_fkey;
alter table brands rename constraint brands_reporting_time_zone_check
  to clients_reporting_time_zone_check;
alter table brands rename constraint brands_reporting_currency_check
  to clients_reporting_currency_check;
alter table brands rename constraint brands_name_check
  to clients_name_check;
alter table brands rename constraint brands_id_key
  to clients_id_key;
alter table brands rename constraint brands_pkey
  to clients_pkey;
alter table brands rename to clients;
