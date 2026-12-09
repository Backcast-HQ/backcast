# 0013. Leads are the brand's chosen key events

- Status: Accepted
- Amends: [0009](0009-semantic-layer-and-query-api.md): `leads` binds to GA4 key events the brand
  chooses, not to ad platform conversion actions by category.
- Date: 2026-12-08

## Context

ADR 0009 bound `leads` to ad platform conversion actions in lead categories, which waited on the
Google stream carrying primary conversions per action. Until then a lead generation brand has no
leads at all, and the brand types from ADR 0012 put leads first on its Overview.

What counts as a lead differs by business, and EJ's first lead generation brand counts form fills
of one particular type. Those are GA4 key events, which the warehouse already holds by event name
(`wh.web_key_event_daily`). Ad platforms only see leads their ads drove; GA4 sees every lead the
site took, from any channel.

## Decision

- Each brand keeps a list of GA4 key event names that count as its leads (`brands.lead_events`,
  migration 0019). Owners and admins tick them on the brand's settings, from the events its GA4
  reported in the last 90 days, or type names it hasn't reported yet.
- `leads` is the sum of `key_events` in `wh.web_key_event_daily` over the chosen names, for the
  brand's GA4 accounts in reports. Each name counts once, so no event counts twice. A day GA4
  reported (it has sessions for the brand's accounts) with none of the chosen events is 0; a day
  with nothing from GA4 is no data (ADR 0002).
- With none chosen, `leads` stays unbound and says so, as before. `cost_per_lead` follows.
- Ad-attributed leads by conversion category, ADR 0009's binding, can come back as its own metric
  when the Google stream carries primary conversions per action. It is not summed with this one.

## Consequences

- A lead generation brand gets leads and cost per lead from the day it connects GA4.
- Leads counts events, not people: one person who sends two forms is two leads, as GA4 counts them.
- Cost per lead divides all ad spend by all leads, whatever channel brought them. That's the
  blended number most teams report; a per-channel cost per lead needs the attributed metric.
