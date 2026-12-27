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
  later system job (built as `backcast rewrap-keys`, see below).
- Rotating a workspace's data key (`Vault.rotateDataKey`) leaves old ciphertexts readable;
  re-encrypting them is the caller's job.
- Unwrapped data keys are cached in process memory, which is fine because they never change. With
  KMS this saves a call per decrypt.

## Amended at build: re-wrapping data keys after a master key rotation

`backcast rewrap-keys` (in the image, and `pnpm --filter @backcast/db rewrap-keys` from a checkout)
moves every `workspace_keys` row not wrapped by the current master key onto it: it unwraps the data
key with whichever configured key wrapped it and wraps it again under the same additional data
(workspace and version), checks the new wrapping opens to the same key, then updates `wrapped_key`
and `master_key_id`. It runs as backcast_system, which already had `update` on `workspace_keys` and
sees every workspace through its `system_all` policy, so no grant or migration was needed; the app
role still can't change a data key. It works in transactions of 100 rows with keyset paging and row
locks, so it's safe to interrupt, to run twice at once, and to run again. A row whose master key
isn't configured, or won't open, is left as it is and counted under its key id, and the command
exits non-zero. It prints counts and key ids only.

Data keys don't change, so ciphertexts, fingerprints and pseudonyms are untouched, and the vault's
in-process cache of unwrapped keys stays valid. Data key rotation (re-encrypting values) is still
the caller's job and has no command. The worker counts data keys by master key at startup, as
backcast_system, and logs a warning naming any earlier key still in use. The command uses the
environment keyring; a host keyring from the `masterKeyring` plugin service rotates its own way.

## Open questions

These are follow-ups outside the decision; answering one tunes a setting or adds to the design
without changing what was decided.

- Cloud: which KMS, and one KMS key per region or per plan?
- Should the AI provider key use the same vault or a separate key purpose? This ADR assumes the same
  vault with its own context.
