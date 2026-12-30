---
"@backcast/web": patch
---

The server side of asking for a new password, and the emails about how someone signs in (ADR 0065).
Every address gets one answer, before anything is looked up. Nothing calls it until the page for it is
there. A change to how someone signs in is written to their workspaces' audit logs, where a host keeps
one.
