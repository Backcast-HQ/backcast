---
"@backcast/web": minor
"@backcast/docs": minor
---

A host deployment that builds the core inside its own workspace can set `BACKCAST_TRACING_ROOT` at build time, so the web app's standalone server traces its files from the host's root and includes the host's installed packages and plugins. A relative value resolves against the web app's folder. Without it, the build is unchanged.
