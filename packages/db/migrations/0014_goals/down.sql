alter table api_keys drop column target_visibility;
drop table target_versions;
drop table targets;
drop table effort_links;
drop table efforts;
drop table engagements;
alter table connections drop constraint connections_workspace_id_client_id_id_key;
-- btree_gist stays: other objects may use it, and it holds no data.
