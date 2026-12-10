---
"@backcast/web": minor
"@backcast/ui": minor
---

Show a saved report, behind `BACKCAST_REPORT_BUILDER=on` (ADR 0019). A brand gains a **Reports** tab
listing its saved reports. A report shows its tabs of key numbers, charts, tables, targets and text,
and its controls: interactive ones as pickers applied together and kept in the link, locked ones
as plain statements a link can't change. Targets are shared only unless the view includes internal
ones. `LineChart` takes a `kind`: `area` (as before), `line` or `bar`.
