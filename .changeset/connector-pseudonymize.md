---
"@backcast/connectors-sdk": minor
"@backcast/db": minor
"@backcast/worker": minor
"@backcast/web": minor
---

Connectors can pseudonymize a person's platform ID with `ctx.pseudonymize(id)` (ADR 0034). It returns the lowercase hex HMAC-SHA256 of the ID under a key for the workspace, which the runner derives from the workspace's earliest data key; the connector never sees the key. The same ID gives the same pseudonym in every connection of a workspace, one that can't be linked to another workspace's, and it survives data key and master key rotation.

The SDK's `testContext` pseudonymizes under a fixed `TEST_PSEUDONYM_KEY`, or under `pseudonymKey` to stand in for another workspace. The change is additive: no existing connector changes.
