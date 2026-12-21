# LinkedIn Ads fixtures

These responses are **built by hand from the Marketing API reference** (version 202610), not
recorded from a live ad account: none was available when the connector was written. Every id, name
and number is made up (`Demo Campaign 1`, ad account `512345678`, member `demoMember1`).

They follow the documented shapes. `adAnalytics` elements carry `pivotValues` (the campaign's URN)
and `dateRange` (`{ year, month, day }`, one day each for `DAILY`), counts as JSON numbers and money
as decimal strings. Campaign `600000004` appears in analytics but in no campaign list, as a deleted
campaign does. The campaign search comes in two pages, to exercise `nextPageToken`; ad account
`512345679` is cancelled, to show a listed account that no longer runs.

`recordings.json` was written by a throwaway script from the connector's own requests, so the URLs
match what the connector asks for. The access token goes in the `Authorization` header, never the
URL.

**Before release, re-record every file here from a real development ad account**, strip tokens, ids
and names, and check the connector still passes.

The `status`, `dailyBudget`, `totalBudget` and `costType` on the `adCampaigns` search (ADR 0053's
`settings_snapshot`) are made up from the Campaigns reference. A real recording must confirm that
`dailyBudget` comes as a Money object (`amount` a decimal string, `currencyCode`) and is left out
of a campaign with only a total budget.
