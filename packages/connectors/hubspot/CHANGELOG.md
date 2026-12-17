# @backcast/connector-hubspot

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
