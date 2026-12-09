---
"@backcast/docs": patch
---

Each release now publishes its Docker images to GHCR, for Intel and Arm: `ghcr.io/backcast-hq/backcast` (`:latest`, `:<version>`, `:<major>.<minor>`), which `docker/compose.yml` already uses, and the all-in-one `:quickstart`. The quick start no longer needs a checkout: `docker run` the published image.
