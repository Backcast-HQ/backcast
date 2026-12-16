---
"@backcast/core": minor
"@backcast/web": patch
---

Custom metrics are on by default (ADR 0044, Stack B): `BACKCAST_CUSTOM_METRICS` now turns them off with `off`. They show and answer only with `BACKCAST_SOURCED_METRICS` on.

Upgrade: to keep custom metrics off, set `BACKCAST_CUSTOM_METRICS=off` before you start the new version. Saved custom metrics are kept either way.
