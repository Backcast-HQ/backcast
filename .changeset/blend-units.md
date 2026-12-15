---
"@backcast/core": minor
"@backcast/db": minor
"@backcast/semantic": minor
"@backcast/web": patch
---

Blends have a unit (ADR 0044, Stack B step 4): migration 0088 adds it, fills it in for existing blends from their parts (a sum is its parts' unit; a ratio times 100 a percent; an amount over anything else an amount; any other ratio a plain ratio), and requires it of a calculated blend. The semantic layer's blend check works it out where it can and takes the team's choice for a quotient or product. `meta.blends` gives each blend's `unit`, and a change of unit is in the blend's change log.

Upgrade: none
