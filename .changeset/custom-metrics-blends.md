---
"@backcast/core": minor
"@backcast/db": minor
"@backcast/semantic": minor
"@backcast/web": patch
---

Calculated blends (ADR 0044, Stack B step 3): a blend can now be built from a custom metric's filtered and calculated steps over any metric of more than one source, rates, blends and custom metrics included. `checkBlendDefinition` checks one on save as a custom metric is checked (loops through custom metrics and blends, units, rates, numbers, filters), and refuses one that reads a single source, which is a custom metric. Its parts are the metrics its own steps read, each answered under the filters above it, beside its value. A blend that another blend reads can't be deleted, only archived.

Upgrade: none
