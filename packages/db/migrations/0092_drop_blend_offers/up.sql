-- No move to sources and no ready-made blend offers (ADR 0045, Decisions 2 and 4). Backcast no
-- longer rewrites saved reports and targets to sources, nor offers blends at setup, on the
-- Overview or in place of a total, so the offers and the record of which brands were moved go.
-- A target's change log and a report's history entries by Backcast (0084) stay: they're history.
drop table source_migrations;
drop table blend_offers;
