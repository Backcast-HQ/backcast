-- Can draft (ADR 0037): whether an API key's MCP client may make drafts for the member who made the
-- key, for them to accept in the app. Off unless set when the key is made.
alter table api_keys add column can_draft boolean not null default false;
