# @backcast/connector-google-ads

## 0.12.0

### Patch Changes

- @backcast/connectors-sdk@0.12.0

## 0.11.0

### Patch Changes

- @backcast/connectors-sdk@0.11.0

## 0.10.0

### Patch Changes

- @backcast/connectors-sdk@0.10.0

## 0.9.0

### Patch Changes

- @backcast/connectors-sdk@0.9.0

## 0.8.0

### Patch Changes

- @backcast/connectors-sdk@0.8.0

## 0.7.0

### Patch Changes

- @backcast/connectors-sdk@0.7.0

## 0.6.0

### Minor Changes

- 409ee1d: Google OAuth clients are workspace apps now, like Meta and Shopify apps: add any number under **Apps**, and connect Google Ads, GA4 and Search Console through any of them. The server's own Google client (`BACKCAST_GOOGLE_CLIENT_ID`) is still used for signing in to Backcast and is offered for connecting after the workspace's own clients, so nothing changes for installs that set it. Migration `0025_google_clients` allows the new kind.

  Google Ads no longer asks for a developer token. Google retired them on September 9, 2026: API access belongs to the OAuth client's Cloud project, and the API ignores the header. The connector sends a token only for older logins that have one, the paste form drops the field, and the Apps page no longer offers developer tokens (any already added stay stored, unused).

### Patch Changes

- @backcast/connectors-sdk@0.6.0

## 0.5.0

### Patch Changes

- @backcast/connectors-sdk@0.5.0

## 0.4.0

### Patch Changes

- Updated dependencies [31fe64a]
  - @backcast/connectors-sdk@0.4.0

## 0.3.0

### Minor Changes

- 2a59c60: The Google Ads connector: daily campaign performance and conversions per conversion action, read through the REST API (v26) in the account's time zone and currency, with micros kept exact. It refreshes its access token, identifies a login by its Google account id, lists every client account under a login's managers, falls back through a login's managers when an account is reachable only through one, and sorts Google's failures into reconnect, access denied, rate limit and spent quota.

### Patch Changes

- Updated dependencies [37f18af]
  - @backcast/connectors-sdk@0.3.0

## 0.2.0

No changes in this release.

## 0.1.0

No changes in this release.
