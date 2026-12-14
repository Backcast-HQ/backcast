---
"@backcast/web": minor
"@backcast/db": minor
---

Owners and admins can hide a connector for the workspace from Settings → Apps, with a switch per connector in its platform's row. A hidden connector leaves every brand's **Add a connection** list, which says how many are hidden. Connections already made with it keep syncing and showing everywhere, and the switch says so before and after. Every connector shows until hidden. Migration 0081 adds `hidden_connectors`, behind row level security.
