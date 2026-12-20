# Meta Ads fixtures

These responses are **built by hand from the Marketing API reference** (Graph API v26.0), not
recorded from a live ad account: none was available when the connector was written. Every id,
name and number is made up (`Demo Campaign 1`, ad account `act_1234567890`, business
`1000000000001`).

They follow the documented shapes: Insights rows carry every number as a string, `actions`,
`action_values`, `conversions` and `conversion_values` as arrays of `{ action_type, value }`, and
`paging.cursors.after` with `paging.next` only when another page exists. Responses carry the
`x-app-usage`, `x-ad-account-usage` and `x-business-use-case-usage` headers. Request URLs are exact,
with the token sent in the `Authorization` header and never in the URL.

`recordings.json` was written by a throwaway script from the connector's own URL builder, so the
URLs match what the connector asks for.

**Before release, re-record every file here from a real development ad account**, strip tokens,
ids and names, and check the connector still passes.

The `activities`, `campaigns` and `adsets` exchanges (ADR 0053's `change_events` and
`settings_snapshot`) are made up from the Ad Account Activities and Campaign and Ad Set
references, with the same made-up ids. A real recording must confirm:

- The activity `event_type` names used here (`update_ad_set_budget`, `update_campaign_run_status`,
  `update_ad_set_target_spec`, `update_ad_set_bid_strategy`, `create_ad`), and which `object_type`
  values campaigns, ad sets and ads come with (`CAMPAIGN_GROUP` and `AD_SET` here; the connector
  falls back to the event type's words).
- `event_time` as `2026-12-02T16:15:02+0000`, and `since` and `until` taken as Unix seconds.
- `extra_data` as a JSON string with `old_value` and `new_value`, and a budget's values in the
  currency's smallest unit (cents for USD).
- Which permission a refusal of the activity log names, and its code: the connector treats a
  `200`–`299` code or code `10` as "not readable" and compares settings snapshots instead.
- `daily_budget` left out of a campaign whose ad sets hold the budget, and Meta's currency offset
  (whole units for JPY and the other currencies listed in `src/changes.ts`).
