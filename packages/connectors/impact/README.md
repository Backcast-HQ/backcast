# Impact.com connector

Counts a brand's affiliate actions from Impact.com's Brand API:
https://integrations.impact.com/impact-brand/reference. Built to ADR 0056 (issue #336). Impact is
its own source: its sales are never added to Shopify's revenue, and its commission never to ad
spend or ROAS.

## Connecting

A login is the account SID and an auth token, from Settings, then Technical, then API in Impact,
sent as HTTP Basic (`SID:token`). The pair reaches one account, so the login has no identity key:
the core fingerprints it (ADR 0010). `listAccounts`, `describeAccount` and `check` list the
account's programs (`GET /Advertisers/{AccountSID}/Campaigns`); Impact's API gives the account no
name, so it's named by its programs. `check` also refuses credentials for another account than the
connection's `accountSid`. 401 asks for new credentials; 403 says the token can't read actions; 429
fails the run with Impact's `Retry-After`. The connection takes the brand's reporting zone.

## Streams

| Stream                   | Grain | Key                              | Notes                                              |
| ------------------------ | ----- | -------------------------------- | -------------------------------------------------- |
| `affiliate_action_daily` | day   | `partnerId`, `state`, `currency` | Actions, sale amount and commission per brand day. |

Each run lists the account's programs, then reads each program's actions
(`GET /Advertisers/{AccountSID}/Actions?CampaignId=…`) by event date, `ActionDateStart` and
`ActionDateEnd` as date-times with the brand zone's offsets, in ranges of at most 44 brand days
(Impact refuses over 45), following `@nextpageuri`. Each action counts once (by `Id`) on the
brand's day of its `EventDate` (ADR 0028), under its partner (`MediaPartnerId`), state
(`PENDING`, `APPROVED`, `REVERSED`, lowercased) and currency; `Amount` sums into `saleAmount` and
`Payout` into `commission`, as exact decimals. A partner is named by its latest action's
`MediaPartnerName`. An action without an offset on its event date, a partner, a currency or a
known state fails the run.

Every run re-reads 90 days and replaces them, so approvals and reversals move actions between
states on their original days (ADR 0056, answer 2: no locking period can be read from the API).
Backfill reads 1,090 days, just inside Impact's three years. No click stream: Impact documents no
clicks-by-partner-by-day report that can be checked without an account (ADR 0056, "Amended at
build").

Only `Id`, `MediaPartnerId`, `MediaPartnerName`, `State`, `Currency`, `EventDate`, `Amount` and
`Payout` are read from an action. Its order id, customer id and location, IP address, promo code,
shared id and note are dropped in memory and never reach a row or a log.

## Rate limits

Impact allows 1,000 requests an hour. The connector declares 16 a minute, shared by the account. A
90-day pass is three requests a program, plus one to list programs.

## Tests

`test/fixtures/recordings.json` is built from the Brand API reference, not recorded; its README
lists what a real recording must confirm. `impact.contract.test.ts` runs the SDK's contract suite
on it; `impact.test.ts` covers ranges, day edges, sums, paging, naming, errors and that nothing
about an order or a customer lands.
