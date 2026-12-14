drop index api_keys_one_live_mcp;
alter table api_keys drop column purpose;
alter table workspaces drop column mcp_enabled;
