-- Sends outside go, since the earlier check has no word for them, and so do the opt-outs: an
-- earlier version sends no email outside.
delete from plugin_emails where audience = 'outside';
drop index plugin_emails_outside;
alter table plugin_emails drop constraint plugin_emails_audience_check;
alter table plugin_emails
  drop column outside,
  drop column outside_failed,
  add constraint plugin_emails_audience_check check (audience in ('owners', 'members', 'user'));
drop table outside_recipients;
