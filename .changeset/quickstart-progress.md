---
"@backcast/web": patch
---

The quick start says what it's doing and when it's ready. The container's log now has a short `backcast:` line for each step it takes (passwords and keys generated and where they live, the database created, how many migrations it applied or that the database is up to date, the worker and web app started, whether the demo workspace loads), then `backcast: ready (v<version>). Open http://localhost:3000 …` once the web app answers, or a pointer to `docker logs backcast` if it doesn't within three minutes. The documented command adds `--pull always`, so a machine that pulled `:quickstart` before starts the newest release rather than the cached one, and follows the log until the ready line instead of printing only the container ID.
