# 0026. Email rates over deliveries that report engagement

- Status: Proposed
- Date: 2026-12-10

## Context

The catalog's email inputs are `delivered`, `opens`, `email_clicks` and `unsubscribes`. They are
bound to `wh.email_campaign_daily` and `wh.email_flow_daily` with `send_channel = 'email'`. Its
rates are ratios of sums over them:

- `open_rate` = opens / delivered
- `click_rate` = email_clicks / delivered
- `unsubscribe_rate` = unsubscribes / delivered

Klaviyo is the only source today. Its `opens` and `clicks` are totals, not its `_unique`
statistics, which can't be summed across days. Klaviyo's docs don't say whether they include Apple
Mail Privacy Protection opens or bot clicks.

HubSpot (ADR 0022) also reports delivered, opens, clicks and unsubscribes per marketing email. Its
API doesn't document:

- the counter names;
- whether `counters.open` and `counters.click` count unique recipients or events;
- whether they follow the portal's bot filtering setting. That setting is on by default and
  removes Apple MPP opens, security scanners and corporate screeners.

A source whose deliveries are known but whose opens and clicks can't be summed with the others
breaks the rates. Bind only its `delivered` and Klaviyo's opens end up over both platforms'
deliveries. Leave the source out entirely and its deliveries and unsubscribes, which are well
defined, are lost too.

ADR 0022, "Amended at build" item 5, keeps HubSpot's emails out of every shared email metric for
now, on `send_channel` `hubspot_email`. That's safe, but it keeps out more than it must
([#104](https://github.com/Backcast-HQ/backcast/issues/104)).

## Decision

1. **Opens and clicks may be unknown.** `opens` and `clicks` on `wh.email_campaign_daily` and
   `wh.email_flow_daily` become nullable, both null or both set: a check like the one on
   conversions. Null means the source's counts don't match the catalog's definition. It never means
   zero.
2. **A new catalog input, `delivered_with_engagement`.** It sums `delivered` over the rows whose
   opens and clicks are known. It's an input for rates, not a metric shown on its own.
3. **The open and click rates use it.** `open_rate` is opens / delivered_with_engagement, and
   `click_rate` is email_clicks / delivered_with_engagement. Both remain ratios of sums, and on
   Klaviyo-only brands nothing changes, because every row reports engagement.
4. **`delivered`, `unsubscribes` and `unsubscribe_rate` keep all email rows.** A source with
   unknown engagement still counts toward deliveries and unsubscribes.
5. **HubSpot moves back to `send_channel` `email`.** Its opens and clicks are null until a recorded
   check (below) shows they match the catalog's definition. Raw keeps its counters whole, so binding
   them later is a reload, not a re-read.

## Consequences

- One cross-platform email figure stays correct when a source's engagement counts don't match, and
  sources aren't held out wholesale.
- The catalog gains an input that dashboards don't list. The metric picker and the AI tools have to
  hide it, as they already hide rate-only inputs such as `won_deals_with_amount`.
- Changing the rates' denominator is a change to the metric catalog, a shared contract, so it
  needs a maintainer to accept this ADR before anything is built.
- For a brand with HubSpot as well as Klaviyo, `open_rate` and `click_rate` describe Klaviyo's
  sends only, and the API answer says so in a warning.
- Building it needs a migration that makes the two columns nullable with the all-or-none check,
  with up and down tests, plus binding and semantic tests for mixed brands.

## Open questions

- Are HubSpot's API counters (`counters.open`, `counters.click`) unique or total, and do they
  follow the portal's bot filtering? A real, stripped recording settles this. The recording should
  come from a portal with filtering on and then off, compared with the email's Performance page. If
  they turn out to be totals, filtered or not as Klaviyo's are, HubSpot can bind straight to
  `opens` and `email_clicks` and this ADR is only needed for the next source that doesn't match.
- Does Klaviyo's `opens` include Apple MPP opens? Its docs are silent. The catalog's description of
  `opens` should say what it counts once that's known.
- Should a warning name the sources left out of `open_rate`, or is a docs note enough?
