# 0016. Purchases are the brand's chosen conversion actions

- Status: Accepted
- Amends: [0009](0009-semantic-layer-and-query-api.md): attributed `orders` and `revenue` bind to the
  conversion actions the brand chooses, not to the `PURCHASE` category.
- Date: 2026-12-09

## Context

ADR 0009 bound attributed `orders` and `revenue` to conversion actions in the `PURCHASE` category,
primary actions only. Google's conversion re-cut stores `all_conversions` per action, though, so it
can't tell primary actions from secondary ones. Until it can, attributed orders and revenue stay
unbound, and so do ROAS and cost per order on the attributed scope.

A category rule would be wrong even with primary actions. An account often has two Purchase
actions for the same purchases: the Google Ads tag, and the same purchases imported from Google
Analytics. Meta reports one purchase under several types (the pixel's, the app's, offline, and its
deduplicated `omni_purchase`). A custom conversion is a filtered slice of one pixel event, so it
counts some of those purchases again. Which actions are a brand's purchases is something the
people who set up its accounts know, and the platform data doesn't say.

## Decision

- Each brand keeps a list of the conversion actions that count as its purchases:
  `brand_purchase_actions`, migration 0029. Each row is one action, keyed by the connection that
  lands it, because an action id is only unique within its account. A foreign key holds the
  connection to the brand's own, and removing the connection removes its rows.
- Owners and admins tick the actions on the brand's **Conversions** page, next to each action's
  category, count and value for a month. Saving keeps any action chosen before that had no
  conversions in the month shown.
- Attributed `orders` is the sum of `conversions`, and attributed `revenue` the sum of
  `conversions_value`, in `wh.ad_conversion_action_daily` over the chosen actions, for the brand's
  connections in reports. Each action of each account counts once. On a day the same accounts
  reported campaign totals (`ad_campaign_daily`) with no chosen action, the value is 0. A day with
  neither is no data.
- With none chosen, the default stays as it is: attributed `orders` and `revenue` are unbound,
  with a warning that says where to choose. No category rule is applied silently.
- When the chosen actions span more than one ad platform in reports, each metric that adds them up
  carries the `attribution_overlap` warning ADR 0009 called for, naming the providers. This is
  additive to `/v1/query`'s warnings.
- The page warns when the choice counts purchases twice:
  - certainly, for two of Meta's types of one standard event;
  - possibly, for a Meta custom conversion chosen beside another type, since only its rule in Meta
    says which event it slices;
  - possibly, for two Google Purchase actions on one account.

## Consequences

- An ecommerce brand gets attributed revenue, ROAS and cost per order from the day its owners
  choose its purchase actions. Every reader of the semantic layer agrees on what they count.
- The choice is explicit and per brand, so a wrong default can't inflate a number unnoticed.
  Until someone chooses, there's no number.
- Google's chosen actions read `all_conversions`. For a primary action that can be a little higher
  than Google's own Conversions column (it includes conversions Google leaves out of that column).
  When the Google stream carries primary conversions per action, the binding can switch to it
  without changing the choice.
- An action chosen on one connection doesn't follow the brand to a new account. A new connection's
  actions count only once they're chosen.
- Meta custom conversions are flagged as possible double counts, not certain ones, until the Meta
  stream lands each custom conversion's rule.

## Settled at acceptance

A maintainer accepted this ADR as written on December 9, 2026.
