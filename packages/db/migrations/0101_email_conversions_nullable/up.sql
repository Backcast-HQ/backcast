-- Conversions may be unknown (ADR 0026): HubSpot attributes no orders to an email, so its rows leave
-- all three conversion columns null. Null means the source doesn't attribute conversions, never 0.
-- The three are all null or all set: Klaviyo's rows always set them, now enforced here too.
alter table wh.email_campaign_daily
  alter column conversion_metric_id drop not null,
  alter column conversions drop not null,
  alter column conversion_value drop not null,
  add constraint email_campaign_daily_conversions_known
    check (num_nulls(conversion_metric_id, conversions, conversion_value) in (0, 3));

alter table wh.email_flow_daily
  alter column conversion_metric_id drop not null,
  alter column conversions drop not null,
  alter column conversion_value drop not null,
  add constraint email_flow_daily_conversions_known
    check (num_nulls(conversion_metric_id, conversions, conversion_value) in (0, 3));
