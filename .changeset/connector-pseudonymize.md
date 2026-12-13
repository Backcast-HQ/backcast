---
"@backcast/connectors-sdk": minor
"@backcast/db": minor
"@backcast/worker": minor
"@backcast/web": minor
---

Connectors can pseudonymize a person's platform id with `ctx.pseudonymize(id)` (ADR 0034). It returns the lowercase hex HMAC-SHA256 of the id under a key for the workspace. The runner derives that key from the workspace's earliest data key, the same source the vault's fingerprints use. The connector never sees the key.

The same id gives the same pseudonym in every connection of a workspace, and one that can't be linked to another workspace's. It survives data key and master key rotation.

The SDK's `testContext` pseudonymizes under a fixed `TEST_PSEUDONYM_KEY`, or under `pseudonymKey` to stand in for another workspace. The vault gains `pseudonymizer(tx)`.

The change is additive: no existing connector changes.
