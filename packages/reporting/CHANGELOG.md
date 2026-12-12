# @backcast/reporting

## 0.13.0

### Minor Changes

- 480d422: A report's bars by platform, campaign or a field can show up to four metrics in one unit, side by side or stacked, across or as upright columns, and a breakdown can draw as a pie with each slice's share written on it.
- 1479048: A report chart can be a combo: two to four metrics over time on one chart, some as bars and some as lines, like spend as bars with ROAS as a line. Metrics in one unit share an axis and a second unit gets the right axis, never more than two. Its colors come from the brand's chart palette, in light and dark.
- 3c65b75: A brand can have one Dashboard report (migration 0056): `ensureDashboard` makes it from the core's new
  `dashboard` starter and publishes it as version 1; it lists first, and `deleteReport` won't delete
  it on its own.
- 265d003: A report can show a scorecard: one metric on its own tile, with its change, the days it covers, and optionally its trend line and target. Give each its width to lay out a block of headline numbers.
- 6929e9d: A report table can sort by any column, shade its cells by value, show the change in its own column as a percent or a difference, rename its columns, and write each metric short or with set decimals.

### Patch Changes

- Updated dependencies [19a46a5]
- Updated dependencies [39043f7]
- Updated dependencies [bf88b41]
- Updated dependencies [d57c9a2]
- Updated dependencies [a0f085a]
- Updated dependencies [65aaf1a]
  - @backcast/core@0.13.0

## 0.12.0

### Minor Changes

- 08a9c0a: A report module can carry a subtitle: one muted line under its title, such as where its numbers come from. A text module with only a heading and a subtitle starts a section, such as "Paid media" over "Google Ads and Meta Ads". The subtitle is optional, trimmed, and at most 160 characters.
- 979225d: A chart by a breakdown can be drawn as a donut of each value's share of the whole, with a legend of values and shares; up to six slices, the rest summed as Other. Only for a metric that adds up; a rate draws as bars. Adds `donut` to `CHART_KINDS`, with `OVER_TIME_KINDS` and `MAX_DONUT_SLICES`.
- 95e3dad: A chart can be a funnel: two to four metrics as steps, each with its total for the days and its share of the step before (a ratio of the totals, only between counts). Adds `funnel` to `CHART_KINDS`; a funnel compiles to one total request.
- 5238ea2: Report modules sit on a 12-column grid, with three new widths: two thirds, a quarter and a sixth, so up to six key numbers or small cards share a row on a wide screen. On a tablet a quarter is half the row and a sixth a third; on a phone every module is still full width. Reports saved with full, half or third widths look as before.
- d9071e3: A saved report's module can be one to four rows tall on a wide screen, so shorter modules sit beside it; a tall chart over time grows to fill its rows.
- dbfe811: A table by a breakdown can be a pivot: a column per day, week or month and one for each row's total, for one metric, with each period's total in the totals row. Adds `columns` to the table module and the `cells` and `column_totals` query roles; a pivot is never compared. Its CSV has the same grid.

### Patch Changes

- @backcast/core@0.12.0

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
