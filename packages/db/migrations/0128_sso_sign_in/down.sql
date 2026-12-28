-- Sign-ins made through a provider mean nothing without one.
drop function record_departure(text);
drop table membership_departures;
alter table users drop column made_by_provider;
delete from session_handoffs where sign_in_id is null or length(return_path) > 2000;
delete from workspace_sessions where sign_in_id is null;
alter table session_handoffs
  drop constraint session_handoffs_source,
  drop constraint session_handoffs_ttl,
  add constraint session_handoffs_ttl
    check (expires_at > created_at and expires_at <= created_at + interval '2 minutes'),
  drop column sso_email,
  drop column sso_answered_at,
  alter column user_id set not null,
  drop column parent_id,
  drop column provider_id,
  alter column sign_in_id set not null,
  drop constraint session_handoffs_return_path_check,
  add constraint session_handoffs_return_path_check
    check (return_path ~ '^/([^/\\]|$)' and length(return_path) <= 2000);
alter table workspace_sessions
  drop constraint workspace_sessions_source,
  drop column parent_id,
  drop column provider_id,
  alter column sign_in_id set not null;
drop table sso_requests;
