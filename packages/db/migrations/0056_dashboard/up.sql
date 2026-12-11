-- A brand's Dashboard: the one report its Overview shows. It's an ordinary report in every other
-- way (drafts, versions, history, share links), made for the brand from the core's `dashboard`
-- starter the first time anyone opens the brand, so no backfill. At most one per brand; the app
-- won't delete it on its own, and it goes with its brand.
alter table reports add column dashboard boolean not null default false;

create unique index reports_one_dashboard on reports (workspace_id, brand_id) where dashboard;
