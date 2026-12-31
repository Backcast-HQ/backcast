# @backcast/connector-sheets

## 0.24.0

### Patch Changes

- @backcast/connectors-sdk@0.24.0
  - @backcast/connector-csv@0.24.0

## 0.23.0

### Minor Changes

- 6b575a9: Google Sheets connections have a size limit, as CSV files do: 50 MB a tab. Sheets and CSV files can also hold up to 100,000 different rows (day and text values) in any 90 days. Connecting a table past a limit says which one and what to do. If a connected table grows past it, its sync stops and the data already loaded stays.

### Patch Changes

- Updated dependencies [eeb4712]
- Updated dependencies [6b575a9]
- Updated dependencies [25c5278]
  - @backcast/connector-csv@0.23.0
  - @backcast/connectors-sdk@0.23.0

## 0.22.0

### Patch Changes

- Updated dependencies [cd005b4]
- Updated dependencies [3987cfc]
  - @backcast/connectors-sdk@0.22.0
  - @backcast/connector-csv@0.22.0

## 0.21.0

### Patch Changes

- Updated dependencies [a06c053]
  - @backcast/connector-csv@0.21.0
  - @backcast/connectors-sdk@0.21.0

## 0.20.0

### Patch Changes

- Updated dependencies [c2efebf]
  - @backcast/connectors-sdk@0.20.0
  - @backcast/connector-csv@0.20.0

## 0.19.0

### Patch Changes

- @backcast/connectors-sdk@0.19.0
  - @backcast/connector-csv@0.19.0

## 0.18.0

### Patch Changes

- Updated dependencies [d09f22e]
- Updated dependencies [f324170]
- Updated dependencies [245dba7]
- Updated dependencies [751282a]
  - @backcast/connectors-sdk@0.18.0
  - @backcast/connector-csv@0.18.0

## 0.17.0

### Patch Changes

- @backcast/connectors-sdk@0.17.0
  - @backcast/connector-csv@0.17.0

## 0.16.0

### Patch Changes

- Updated dependencies [a09cf1f]
- Updated dependencies [41d7329]
  - @backcast/connectors-sdk@0.16.0
  - @backcast/connector-csv@0.16.0

## 0.15.0

### Patch Changes

- Updated dependencies [572b319]
  - @backcast/connectors-sdk@0.15.0
  - @backcast/connector-csv@0.15.0

## 0.14.0

### Patch Changes

- @backcast/connectors-sdk@0.14.0
  - @backcast/connector-csv@0.14.0

## 0.13.0

### Patch Changes

- Updated dependencies [3b9cc7c]
- Updated dependencies [74b724a]
  - @backcast/connectors-sdk@0.13.0
  - @backcast/connector-csv@0.13.0

## 0.12.0

### Patch Changes

- @backcast/connectors-sdk@0.12.0
  - @backcast/connector-csv@0.12.0

## 0.11.0

### Patch Changes

- Updated dependencies [0e198e6]
  - @backcast/connector-csv@0.11.0
  - @backcast/connectors-sdk@0.11.0

## 0.10.0

### Patch Changes

- @backcast/connectors-sdk@0.10.0
  - @backcast/connector-csv@0.10.0

## 0.9.0

### Patch Changes

- Updated dependencies [cd8a7a8]
  - @backcast/connector-csv@0.9.0
  - @backcast/connectors-sdk@0.9.0

## 0.8.0

### Patch Changes

- Updated dependencies [85964db]
  - @backcast/connector-csv@0.8.0
  - @backcast/connectors-sdk@0.8.0

## 0.7.0

### Patch Changes

- @backcast/connectors-sdk@0.7.0
  - @backcast/connector-csv@0.7.0

## 0.6.0

### Minor Changes

- 4977316: Connect a Google Sheets tab from **Add a connection**: sign in with Google (`spreadsheets.readonly`)
  or paste a login, paste the sheet's link, pick the tab, and choose what each column holds (date,
  text, number or skip) with sample values from each column. The mapping is checked as it's made and
  again against the sheet before saving. The worker syncs sheets into raw; reports don't read them yet.

### Patch Changes

- @backcast/connectors-sdk@0.6.0
  - @backcast/connector-csv@0.6.0

## 0.5.0

### Patch Changes

- @backcast/connectors-sdk@0.5.0
  - @backcast/connector-csv@0.5.0

## 0.4.0

### Patch Changes

- 31fe64a: A client is now a brand everywhere (ADR 0012), so Backcast reads right for an in-house team as well as an agency. Migration 0017 renames the `clients` table to `brands` and every `client_id` column to `brand_id`, with their constraints. A target is **internal** or **shared** (with anyone the team reports to), and an engagement target that reads the whole brand says `brand`; the migration rewrites the stored values, and API keys default to shared targets only.

  Breaking: `POST /v1/query` takes `brand_id` in place of `client_id`, and pages move from `/w/<slug>/c/<id>` to `/w/<slug>/b/<id>` with no redirect. Connector comments now say brand; no connector behaviour changes.

- Updated dependencies [31fe64a]
  - @backcast/connectors-sdk@0.4.0
  - @backcast/connector-csv@0.4.0

## 0.3.0

### Minor Changes

- dd445f9: CSV and Google Sheets connectors: daily rows from a CSV file at a URL or a spreadsheet tab, with blank cells kept as null, exact decimals, European number formats, and dates as people type them.

### Patch Changes

- Updated dependencies [37f18af]
- Updated dependencies [dd445f9]
  - @backcast/connectors-sdk@0.3.0
  - @backcast/connector-csv@0.3.0

## 0.2.0

No changes in this release.

## 0.1.0

No changes in this release.
