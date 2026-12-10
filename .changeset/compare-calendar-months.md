---
"@backcast/semantic": minor
---

A query over whole calendar months compares with whole calendar months: `previous_period` with the same number of months just before (October against September, not August 31 to September 30), and `previous_year` with the same months a year earlier. Other ranges still compare by days.

Upgrade: none. Saved comparisons of whole months now show the calendar month before.
