# @backcast/reporting

## 0.11.0

### Minor Changes

- b874c5b: A Monthly report starter: the headline numbers against the month before and a year before, targets, and the first by day. The monthly report page gets **Save as a report** when the report builder is on, making a saved report from it set to that month.
- f427b9b: Starter templates for saved reports: Summary, Site traffic, Paid media, Organic search, Email, Store sales and Leads, written per brand type. New report starts from all the starters that suit the brand, one starter, or blank, and Add tab can start a tab from a starter.
- b861f6e: Migration 0047: a report can remember the host template it was made from and be locked to it. A locked report takes only name and starting-value changes on every save, publish, discard and restore, and `detachReport` ends that for good. Nothing sets these columns yet.
- 67a5f7f: A report made from an unlocked template says when the template has a new version: Review changes lists what it would change, Use it puts it in the draft (keeping the report's starting values unless you choose the template's), and Keep mine leaves the draft. History names template updates and removed members.

### Patch Changes

- c0f1c0d: The Monthly report starter says what it compares with now that whole months compare with the calendar month before: "the month before", not "the period before".
- Updated dependencies [aa44345]
- Updated dependencies [0605047]
- Updated dependencies [349b9f0]
  - @backcast/core@0.11.0

## 0.10.0

### Minor Changes

- 2991a2e: Add saved reports' storage and definition format (ADR 0019): the `reports` table (migration 0035)
  with RLS and its `system_all` policy, helpers that check a definition before saving it and refuse
  a save that lost a race, and in `@backcast/reporting` the versioned definition schema, the
  report's own controls (a date range, a comparison and filters on any dimension, each with a
  default and an interactive flag, and the URL parser that keeps only a viewer's picks for
  interactive ones), report date ranges, and the compiler that turns each module into query API
  requests. `@backcast/core` exports `MetricKey` and a browser-safe `@backcast/core/query` entry.
  Nothing in the app uses it yet.

### Patch Changes

- Updated dependencies [0fb38fc]
- Updated dependencies [a466234]
- Updated dependencies [eb9a340]
- Updated dependencies [24ac8c3]
- Updated dependencies [2991a2e]
  - @backcast/core@0.10.0

## 0.9.0

No changes in this release.

## 0.8.0

No changes in this release.

## 0.7.0

No changes in this release.

## 0.6.0

No changes in this release.

## 0.5.0

No changes in this release.

## 0.4.0

No changes in this release.

## 0.3.0

No changes in this release.

## 0.2.0

No changes in this release.

## 0.1.0

No changes in this release.
