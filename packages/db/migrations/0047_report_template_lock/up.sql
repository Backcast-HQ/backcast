-- Host templates (ADR 0019, "Amendment: host templates", seam 2): a report made from a host's
-- template remembers it, and may be locked to it. All set or all null: template_source is the name
-- of the plugin that listed the template, template_id the host's id, template_version the version
-- the report follows. locked_definition, set only on a report from a host template, is the
-- definition it keeps to: a write may change only the report's name and its controls' defaults.
alter table reports
  add column template_source text check (length(template_source) between 1 and 214),
  add column template_id text check (template_id ~ '^[a-z0-9_-]{1,64}$'),
  add column template_version integer check (template_version > 0),
  add column locked_definition jsonb check (jsonb_typeof(locked_definition) = 'object'),
  add constraint reports_template_all_or_none check (
    (template_source is null) = (template_id is null)
    and (template_source is null) = (template_version is null)
  ),
  add constraint reports_locked_from_template check (
    locked_definition is null or template_source is not null
  ),
  -- A report starts from a built-in starter or a host's template, never both.
  add constraint reports_starter_or_template check (
    template_key is null or template_source is null
  );

create index reports_template on reports (workspace_id, template_source, template_id)
  where template_source is not null;

-- template_version: set on every entry a template's proposal writes (seam 3), so History can say
-- so. proposed_version: set only on a proposal waiting beside an unlocked report's draft chain.
alter table report_versions
  add column template_version integer check (template_version > 0),
  add column proposed_version integer check (proposed_version > 0),
  add constraint report_versions_proposed_from_template check (
    proposed_version is null or proposed_version is not distinct from template_version
  );
