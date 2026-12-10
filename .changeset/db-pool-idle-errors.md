---
"@backcast/db": patch
"@backcast/auth": patch
---

An idle database connection that Postgres ends, when it restarts or fails over or a proxy closes a quiet connection, no longer crashes web or the worker. It's logged as a warning, with its error code and never the connection string, and the next query opens a new connection.
