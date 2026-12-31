# @backcast/connector-attentive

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

### Minor Changes

- 146c5a4: New Attentive connector package (issue #330, ADR 0055): a brand's SMS and email campaigns and journeys from the two CSV files Attentive writes to the brand's SFTP account each night, General Events and Conversions. Counts per message, channel and brand day: sends, deliveries (a text's are its sends, as the feed has no text delivery event), bounces, opens, clicks, opt-outs, and the orders Attentive attributes to each message. It keeps no subscriber data: the feeds' phone, email and client id columns are skipped as each row is parsed. It connects with the brand's SFTP host, username, and password or private key, optionally pinning the server's host key, holds its SFTP connections to the connectors' egress policy, starts with up to 30 days of history (what Attentive keeps), and re-reads 4 days. The docs have an Attentive page. Not synced yet: the warehouse and worker pick it up in following changes.

  Upgrade: none.

### Patch Changes

- @backcast/connectors-sdk@0.21.0
