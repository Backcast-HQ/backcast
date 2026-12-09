---
"@backcast/goals": patch
---

`assignEfforts` refuses an archived engagement, and holds the engagement while efforts move in, so it can't be archived at the same moment. `setTargetValue` can now start a target earlier, from a day before every value set so far, without changing any value already in force; changing a value from a day between set values is still refused, with a message that says which day to change from.
