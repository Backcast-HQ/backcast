# @backcast/connector-mailchimp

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

- 429c7ac: New Mailchimp connector package (ADR 0026): each email campaign that has sent, on the brand day it was sent, with its report's lifetime counts (sent, delivered, bounces, opens, clicks, unsubscribes) restated for 60 days, as HubSpot's marketing emails are. With a store connected to Mailchimp, the orders it attributes to each campaign and their total come too; with none they're unknown, never zero. It connects with a Mailchimp API key on the key's data center, checks on every run that the key still reaches the connected account, and reads counts only: no recipient, email address or activity record. RSS campaigns, automations and customer journeys aren't read: Mailchimp reports them as lifetime totals over many sends, with no day to put them on. A new docs page, Connectors → Mailchimp.

  Upgrade: none.

### Patch Changes

- 97ddd63: Mailchimp becomes a third email source (ADR 0026, amended at build). Its campaigns load into the email campaign tables as `send_channel` `email`, one row per campaign on the brand day it was sent, so every email input and rate has a Mailchimp source, `delivered@mailchimp`, `open_rate@mailchimp` and so on, never added to Klaviyo's or HubSpot's. **Email conversions** and **Email conversion value** gain Mailchimp as a source too, from the orders a connected store attributes to a campaign; an account with no store leaves them unknown. Each Mailchimp campaign becomes an email campaign effort. The worker syncs Mailchimp, and the generated email metric docs list it.

  Upgrade: none.

- @backcast/connectors-sdk@0.21.0
