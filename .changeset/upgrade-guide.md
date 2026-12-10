---
"@backcast/web": minor
"@backcast/docs": patch
---

Self-hosters get an upgrade guide: the versioning policy, a backup and a pinned image tag before
each upgrade, step-by-step upgrades for Docker Compose, the all-in-one image and managed Postgres,
skipping versions, checking the result and going back. A new Upgrade notes page lists what each
version from 0.5.0 asks of an install. `/api/health` now also returns the running `version`, and
the image answers `backcast --version`.
