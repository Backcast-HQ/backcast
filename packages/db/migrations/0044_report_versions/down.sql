-- Back to one definition per report: readers keep seeing only what was published, so each report
-- takes its latest published version first. Drafts that were never published are lost.
update reports r
set name = v.name, definition = v.definition
from report_versions v
where v.workspace_id = r.workspace_id
  and v.report_id = r.id
  and v.version = r.published_version;

drop table report_versions;
alter table reports drop column published_version;
