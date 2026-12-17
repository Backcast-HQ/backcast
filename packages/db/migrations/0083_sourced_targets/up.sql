-- Targets on one source or a team's blend (ADR 0042, step 7): a target's metric may name its
-- source (`spend@meta-ads`, a sheet's column on its connection, `custom.calls@<connection id>`) or
-- a blend (`blend.total_ad_spend`), as well as a catalog key. The app checks the key against the
-- catalog and the brand's blends before it's written, behind BACKCAST_SOURCED_METRICS; the
-- database only checks its shape.
alter table targets drop constraint targets_metric_key_check;
alter table targets add constraint targets_metric_key_check check (
  metric_key ~ '^[a-z][a-z0-9_]{0,63}(@[a-z][a-z0-9-]{0,62}[a-z0-9])?$'
  or metric_key ~ '^custom\.[^@[:space:]]{1,64}@[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  or metric_key ~ '^blend\.[a-z][a-z0-9_]{0,62}$'
);
