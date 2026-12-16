---
"@backcast/semantic": patch
"@backcast/web": patch
---

A picked metric (ADR 0044) grouped by a dimension now answers no value, not 0, for a group or day with none of its rows: a table of a custom event's value by form showed "(not set)" as $0.00. Standard metrics keep their rule that a day the source reported is 0 where a group has none of its rows.
