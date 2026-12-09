---
"@backcast/web": minor
"@backcast/worker": minor
"@backcast/db": minor
"@backcast/docs": minor
---

A new **Health** page in the workspace's menu lists every connection across all brands, with its state, when it last synced, the day it's complete through and why its last sync failed. Filter it to **Failing** or **Needs a login**; owners and admins can **Sync now** and pause or resume loading from it, and anyone can open the connection on its brand's page. The brand's **Connections** page shows the last error too. Backcast stores only the kind of failure (migration 0031), never the platform's message, which can quote account data.
