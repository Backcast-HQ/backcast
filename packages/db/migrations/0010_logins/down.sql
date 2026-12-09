drop table connection_logins;
drop table login_credentials;
drop table logins;
alter table connections drop constraint connections_workspace_id_id_provider_key;
