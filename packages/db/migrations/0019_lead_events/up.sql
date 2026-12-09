-- Which GA4 key events count as a brand's leads (ADR 0012's follow-up): a form fill of one type
-- for one business, a call or a sign-up for another. Empty until someone chooses, and while it's
-- empty the leads metric has no source. GA4 event names are letters, digits and underscores.
alter table brands
  add column lead_events text[] not null default '{}'
  constraint brands_lead_events_check
  check (
    cardinality(lead_events) <= 50
    and array_position(lead_events, null) is null
    and '' <> all (lead_events)
    and array_to_string(lead_events, ',') ~ '^([A-Za-z][A-Za-z0-9_]{0,39}(,|$))*$'
  );
