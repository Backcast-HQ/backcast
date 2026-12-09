# 0006. Credential encryption

- Status: Accepted
- Amended by: [0010](0010-logins-and-connections.md): connector credentials are
  sealed per login, context `login:<id>:credentials`.
- Date: 2026-12-07

## Context

Backcast stores OAuth refresh tokens, API keys for every connector and each workspace's AI provider
key. A leaked database dump or backup must not hand those over. Self-hosters run on a single host
with no KMS; Cloud will have one.

## Decision

Envelope encryption with a data key per workspace.

- Each workspace gets a random 256-bit data key on first use, stored in `workspace_keys` wrapped by
  the master key, under the same RLS as every other table. The app role can insert and read data
  keys, never update or delete them.
- Values are sealed with AES-256-GCM and a random 96-bit nonce. The additional data names the
  workspace, the data key version and a caller-chosen context (such as
  `connection:<id>:credentials`), so a ciphertext copied to another row or workspace fails to open.
- A ciphertext is `tv1.<data key version>.<base64url(nonce | ciphertext | tag)>`.
- The master key sits behind a `MasterKeyring` interface. Self-host reads `BACKCAST_MASTER_KEY` (32
  bytes, base64 or hex) and accepts old keys in `BACKCAST_MASTER_KEY_PREVIOUS` for rotation. Each
  wrapped data key records which master key wrapped it. Cloud implements the same interface with
  KMS, in `backcast-cloud`.
- Decrypted values come back as a `Secret`, which prints, logs and serializes as `[redacted]`.
- All logging goes through `createLogger`, which scrubs sensitive keys, `Secret`s, bearer tokens,
  passwords in URLs and credential query parameters before writing.
- The worker refuses to start without a valid master key. The web app gets the same check when it
  first saves credentials.

## Consequences

- A database dump or backup alone exposes no credentials. Losing the master key loses every saved
  credential; the self-host docs say to back it up apart from the database.
- Rotating the master key needs no data migration: new data keys use the new key and old ones still
  unwrap. Re-wrapping old data keys onto the new master key, so the old one can be retired, is a
  later system job.
- Rotating a workspace's data key (`Vault.rotateDataKey`) leaves old ciphertexts readable;
  re-encrypting them is the caller's job.
- Unwrapped data keys are cached in process memory, which is fine because they never change. With
  KMS this saves a call per decrypt.

## Open questions

These are follow-ups outside the decision; answering one tunes a setting or adds to the design
without changing what was decided.

- Cloud: which KMS, and one KMS key per region or per plan?
- Should the AI provider key use the same vault or a separate key purpose? This ADR assumes the same
  vault with its own context.
