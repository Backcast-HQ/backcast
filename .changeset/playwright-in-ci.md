---
"@backcast/demo": minor
"@backcast/web": patch
---

Run the browser checks in CI. `pnpm --filter @backcast/demo load` loads the demo workspace into a migrated database in the foreground, for CI and local e2e databases. The Playwright config keeps a trace and a screenshot of each failed test, and never reuses a stray server in CI.
