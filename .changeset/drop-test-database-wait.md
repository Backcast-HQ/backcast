---
---

Tests only: a test database is dropped once its own sessions have ended, so a forced drop no longer kills a connection that's still closing.
