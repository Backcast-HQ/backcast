# @backcast/connector-callrail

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

### Minor Changes

- 78ed410: New CallRail connector package (ADR 0049): a company's inbound calls and form submissions, counted per brand day by tracking number, source, medium and campaign (and form name), with how many were answered, went to voicemail, came from first-time callers, were marked good lead or not a lead, and the values your team set. It connects with a CallRail user's API key, checks on every run that the key still sees the connection's company, backfills CallRail's 25 months, and re-reads 60 days so later scoring is counted. No caller's number, name, recording or form field is kept, and outbound calls are left out. The worker syncs it.

  Upgrade: none.

### Patch Changes

- Updated dependencies [c2efebf]
  - @backcast/connectors-sdk@0.20.0
