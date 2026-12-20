-- Drops the call and form submission tables (ADR 0049) with what they hold, and the CallRail lead
-- choices saved on brands. A re-sync reads CallRail's 25 months again.
alter table brands drop column lead_forms, drop column lead_call_rule;
drop table wh.call_trackers;
drop table wh.form_submission_daily;
drop table wh.call_daily;
