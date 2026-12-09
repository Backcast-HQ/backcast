alter table sync_state
  drop constraint sync_state_last_error_at,
  drop column last_error_at,
  drop column last_error;
