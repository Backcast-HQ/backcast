---
"@backcast/db": minor
"@backcast/web": minor
---

Saved reports have a draft and published versions (migration 0044). Saving changes the draft; **Publish** in the builder makes it the next version, and the report's page shows the published version with its number, or the draft marked "Draft, not published" before the first publish. Every save and publish is kept in the report's history. Existing reports are published as version 1, so readers see what they saw before.

Upgrade: none. The migration publishes every existing report as version 1.
