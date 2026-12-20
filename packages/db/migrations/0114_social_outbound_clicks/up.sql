-- Organic TikTok and Pinterest (ADR 0050). Clicks that take a person off the platform to a link the
-- account set: a Pin's destination (Pinterest's outbound clicks), a TikTok profile's bio link. Apart
-- from `clicks`, which stays on-platform clicks on content. Nullable, as every social measure is:
-- YouTube, LinkedIn, Facebook Pages and Instagram leave it null, no data, not 0. Postgres applies
-- the change to every partition.
alter table wh.social_account_daily
  add column outbound_clicks bigint check (outbound_clicks >= 0);
