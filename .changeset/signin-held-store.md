---
"@backcast/db": minor
---

Migration 0130 adds `held_sign_ins`: a Google or Microsoft sign-in waiting for a password or for proof
of the address, kept by hash for fifteen minutes and used once (ADR 0065). Nothing uses it yet.
