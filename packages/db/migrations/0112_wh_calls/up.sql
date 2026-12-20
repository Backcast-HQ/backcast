-- Phone calls and form submissions (ADR 0049). Named for the subject, not the provider: CallRail
-- fills them first, and another call tracking provider can fill them under its own ADR. Counts per
-- day, never a record per call: no caller number, name, email, recording, transcript, note, form
-- field, click id, keyword or landing page lands anywhere. Days are the brand's reporting days:
-- the connection takes the brand's zone, and each call's instant is bucketed into it.

-- Inbound calls per day, by tracking number and CallRail's source, medium and campaign as it
-- reports them ('' where unset). Missed calls (calls less answered) and unscored calls (calls less
-- good and not-a-lead) are computed, never stored. A day with no calls has no row. Restated by
-- delete and insert over 60 days, so scoring and values set later reach the day. Partitioned by
-- month on date: call ensure_month_partitions before writing a window.
create table wh.call_daily (
  workspace_id uuid not null,
  connection_id uuid not null,
  date date not null,
  tracker_id text not null check (length(tracker_id) <= 100),
  source text not null check (length(source) <= 200),
  medium text not null check (length(medium) <= 200),
  campaign text not null check (length(campaign) <= 500),
  source_tz text not null check (public.is_time_zone_name(source_tz)),
  calls bigint not null check (calls > 0),
  answered_calls bigint not null check (answered_calls >= 0),
  voicemail_calls bigint not null check (voicemail_calls >= 0),
  first_time_calls bigint not null check (first_time_calls >= 0),
  -- Answered calls from first-time callers: the `answered_first_time_calls` lead rule's count.
  answered_first_time_calls bigint not null check (answered_first_time_calls >= 0),
  duration_seconds bigint not null check (duration_seconds >= 0),
  answered_duration_seconds bigint not null check (answered_duration_seconds >= 0),
  good_lead_calls bigint not null check (good_lead_calls >= 0),
  not_a_lead_calls bigint not null check (not_a_lead_calls >= 0),
  -- The values a team typed on its calls, summed over the calls that have one: null, never 0,
  -- where none does. CallRail gives no currency: it's the connection's (ADR 0049, answer 3).
  call_value numeric(20, 6),
  valued_calls bigint not null check (valued_calls >= 0),
  currency char(3) check (currency ~ '^[A-Z]{3}$'),
  run_id uuid not null,
  check (answered_calls <= calls),
  check (voicemail_calls <= calls),
  check (first_time_calls <= calls),
  check (answered_first_time_calls <= answered_calls),
  check (answered_first_time_calls <= first_time_calls),
  check (good_lead_calls + not_a_lead_calls <= calls),
  check (valued_calls <= calls),
  check (answered_duration_seconds <= duration_seconds),
  check ((call_value is null) = (valued_calls = 0)),
  check ((call_value is null) = (currency is null)),
  primary key (workspace_id, connection_id, date, tracker_id, source, medium, campaign),
  foreign key (workspace_id, connection_id)
    references connections (workspace_id, id) on delete cascade
) partition by range (date);

-- Form submissions per day, by CallRail's name for the form (never its URL, which can carry
-- personal data in a query string) and its source, medium and campaign, '' where unset.
create table wh.form_submission_daily (
  workspace_id uuid not null,
  connection_id uuid not null,
  date date not null,
  form_name text not null check (length(form_name) <= 200),
  source text not null check (length(source) <= 200),
  medium text not null check (length(medium) <= 200),
  campaign text not null check (length(campaign) <= 500),
  source_tz text not null check (public.is_time_zone_name(source_tz)),
  submissions bigint not null check (submissions > 0),
  first_time_submissions bigint not null check (first_time_submissions >= 0),
  good_lead_submissions bigint not null check (good_lead_submissions >= 0),
  not_a_lead_submissions bigint not null check (not_a_lead_submissions >= 0),
  submission_value numeric(20, 6),
  valued_submissions bigint not null check (valued_submissions >= 0),
  currency char(3) check (currency ~ '^[A-Z]{3}$'),
  run_id uuid not null,
  check (first_time_submissions <= submissions),
  check (good_lead_submissions + not_a_lead_submissions <= submissions),
  check (valued_submissions <= submissions),
  check ((submission_value is null) = (valued_submissions = 0)),
  check ((submission_value is null) = (currency is null)),
  primary key (workspace_id, connection_id, date, form_name, source, medium, campaign),
  foreign key (workspace_id, connection_id)
    references connections (workspace_id, id) on delete cascade
) partition by range (date);

-- Each tracker's name and kind (a dimension), so a renamed number shows its new name on all
-- history. Tracking phone numbers aren't stored: the name is what reports show.
create table wh.call_trackers (
  workspace_id uuid not null,
  connection_id uuid not null,
  tracker_id text not null check (length(tracker_id) between 1 and 100),
  name text not null check (length(name) <= 200),
  -- `source`: a number per channel; `session`: a pool swapped per web visitor.
  type text not null check (type in ('source', 'session')),
  -- CallRail's source type for a source tracker (search, google_my_business, offline...).
  source_type text check (length(source_type) between 1 and 100),
  status text not null check (status in ('active', 'disabled')),
  run_id uuid not null,
  updated_at timestamptz not null default now(),
  check (type = 'source' or source_type is null),
  primary key (workspace_id, connection_id, tracker_id),
  foreign key (workspace_id, connection_id)
    references connections (workspace_id, id) on delete cascade
);
create trigger call_trackers_updated_at before update on wh.call_trackers
  for each row execute function set_updated_at();

-- The CallRail outcomes a brand counts as its leads (ADR 0049), beside its GA4 key events: leads
-- from CallRail are `leads@callrail`, never added to `leads@ga4`.
alter table brands
  add column lead_call_rule text not null default 'none'
    check (lead_call_rule in ('none', 'all_calls', 'first_time_calls',
      'answered_first_time_calls', 'qualified_calls')),
  add column lead_forms text not null default 'none'
    check (lead_forms in ('none', 'all_submissions', 'first_time_submissions',
      'qualified_submissions'));

alter table wh.call_daily enable row level security;
alter table wh.call_daily force row level security;
create policy workspace_isolation on wh.call_daily
  using (workspace_id = app_workspace_id())
  with check (workspace_id = app_workspace_id());
create policy system_all on wh.call_daily to backcast_system using (true) with check (true);

alter table wh.form_submission_daily enable row level security;
alter table wh.form_submission_daily force row level security;
create policy workspace_isolation on wh.form_submission_daily
  using (workspace_id = app_workspace_id())
  with check (workspace_id = app_workspace_id());
create policy system_all on wh.form_submission_daily to backcast_system
  using (true) with check (true);

alter table wh.call_trackers enable row level security;
alter table wh.call_trackers force row level security;
create policy workspace_isolation on wh.call_trackers
  using (workspace_id = app_workspace_id())
  with check (workspace_id = app_workspace_id());
create policy system_all on wh.call_trackers to backcast_system using (true) with check (true);

grant select, insert, update, delete on wh.call_trackers to backcast_app, backcast_system;
grant select, insert, delete on wh.call_daily, wh.form_submission_daily
  to backcast_app, backcast_system;
