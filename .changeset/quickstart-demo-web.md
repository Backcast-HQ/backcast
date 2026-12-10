---
"@backcast/web": patch
---

The quick start offers "Open the demo workspace" again. Its script gave `BACKCAST_DEMO=on` to the worker but not to the web app, so the demo loaded but nobody could open it. Both processes get it now. Pull the new quick start image and recreate the container with the same volume (`docker rm -f` it, then `docker run` again with the same `-v`): the demo already loaded stays, and nothing else changes. Docker Compose installs were never affected, since both services read `BACKCAST_DEMO` from the same `.env`.
