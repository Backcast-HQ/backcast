-- Locked reports become ordinary reports, and proposals ordinary history entries.
alter table report_versions
  drop constraint report_versions_proposed_from_template,
  drop column proposed_version,
  drop column template_version;

drop index reports_template;

alter table reports
  drop constraint reports_starter_or_template,
  drop constraint reports_locked_from_template,
  drop constraint reports_template_all_or_none,
  drop column locked_definition,
  drop column template_version,
  drop column template_id,
  drop column template_source;
