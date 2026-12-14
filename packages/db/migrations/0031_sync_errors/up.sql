-- Why a stream's last run failed, as a fixed code the app turns into words, and when. Never the
-- error's message: platform errors can quote request bodies, account data or tokens. Set by a
-- failed run, cleared by a clean one, and left alone by a run that waited out a quota.
alter table sync_state
  add column last_error text check (last_error in (
    'no_login',
    'access_denied',
    'platform_unavailable',
    'platform_refused',
    'bad_data',
    'held',
    'config',
    'no_time_zone',
    'warehouse',
    'unknown'
  )),
  add column last_error_at timestamptz,
  add constraint sync_state_last_error_at check ((last_error is null) = (last_error_at is null));
