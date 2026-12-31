# @backcast/connector-hubspot

## 0.24.0

### Patch Changes

- @backcast/connectors-sdk@0.24.0

## 0.23.0

### Patch Changes

- Updated dependencies [25c5278]
  - @backcast/connectors-sdk@0.23.0

## 0.22.0

### Patch Changes

- Updated dependencies [cd005b4]
- Updated dependencies [3987cfc]
  - @backcast/connectors-sdk@0.22.0

## 0.21.0

### Patch Changes

- @backcast/connectors-sdk@0.21.0

## 0.20.0

### Patch Changes

- Updated dependencies [c2efebf]
  - @backcast/connectors-sdk@0.20.0

## 0.19.0

### Patch Changes

- @backcast/connectors-sdk@0.19.0

## 0.18.0

### Minor Changes

- 770780e: HubSpot marketing emails (ADR 0026). The HubSpot connector gains a `marketing_emails` stream: each email that has sent, on the day it was published, with its sent, delivered, bounced, open, click and unsubscribe counts, re-read for 60 days. They land in the email tables as HubSpot's own source (`delivered@hubspot`, `open_rate@hubspot` and so on), never added into Klaviyo's, and each email becomes an effort. HubSpot attributes no orders to an email, so migration 0101 lets an email's conversions be unknown (all three columns null together), and email conversions stay Klaviyo's alone. A portal without Marketing Hub, or a key without the `content` scope, reads no emails and stays healthy.

  Upgrade: none. The migration runs on start. Add the `content` scope to a HubSpot key to load its portal's marketing emails.

- 245dba7: HubSpot deals deleted permanently, or while syncing was off, now leave Backcast (ADR 0041). Once a week, after a clean sync, the worker lists every deal HubSpot still has and removes the ones it no longer has from raw and wh. A pass that would remove more than a tenth of the deals (and more than 10) removes none. It's logged, and the reason is kept on the stream's sync state. The SDK adds `runLiveIds`, which stages the listing in batches of 5,000 and removes nothing when the listing fails or stops.

  Upgrade: none.

### Patch Changes

- Updated dependencies [d09f22e]
- Updated dependencies [f324170]
- Updated dependencies [245dba7]
- Updated dependencies [751282a]
  - @backcast/connectors-sdk@0.18.0

## 0.17.0

### Patch Changes

- @backcast/connectors-sdk@0.17.0

## 0.16.0

### Patch Changes

- Updated dependencies [a09cf1f]
- Updated dependencies [41d7329]
  - @backcast/connectors-sdk@0.16.0

## 0.15.0

### Patch Changes

- Updated dependencies [572b319]
  - @backcast/connectors-sdk@0.15.0

## 0.14.0

### Patch Changes

- @backcast/connectors-sdk@0.14.0

## 0.13.0

### Patch Changes

- Updated dependencies [3b9cc7c]
- Updated dependencies [74b724a]
  - @backcast/connectors-sdk@0.13.0

## 0.12.0

### Minor Changes

- 7c4c407: A HubSpot connector (ADR 0022), connected with a HubSpot service key or a private app's access token. It reads new contacts per day by lifecycle stage and original source, as counts with no contact data; and deals as records, replaced whole when they change and removed when HubSpot archives them. Marketing emails aren't loaded yet (#104). A HubSpot connection counts the brand's reporting days. New catalog metrics: `crm_contacts`, `deals_created`, `pipeline_created`, `deals_won`, `deals_lost`, `deals_closed`, `won_revenue`, `won_deals_with_amount`, `deal_win_rate` and `average_deal_size`. Migration 0042 adds `wh.crm_contact_daily`, `wh.crm_deals` and `wh.crm_pipelines`, and the `hubspot` platform app kind. A group-restated warehouse mapping can now upsert names into a dimension table, as window mappings do. See "HubSpot" in the connector docs.

### Patch Changes

- 98bb177: Data retention (ADR 0025) keeps HubSpot deals whole. The daily job never drops `wh.crm_deals` partitions, and deal loads take no floor, so a deal created before the limit and won later still counts, and no win leaves a month that is still kept. HubSpot deal rows in raw are now dated by the deal's last change, with its creation instant beside them, so raw's limit never drops a deal that is still changing.
- @backcast/connectors-sdk@0.12.0
