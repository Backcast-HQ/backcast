import type pg from "pg";
import { MasterKeyError, type MasterKeyring } from "./master-key.ts";
import { keyAad } from "./vault.ts";

export interface RewrapResult {
  /** Data keys moved onto the current master key by this run. */
  rewrapped: number;
  /** Data keys on the current master key once the run is done, re-wrapped or not. */
  current: number;
  /** Data keys left where they were, by the master key that wraps them. */
  failed: { masterKeyId: string; count: number; reason: "not_configured" | "unreadable" }[];
}

interface KeyRow {
  workspace_id: string;
  version: number;
  master_key_id: string;
  wrapped_key: string;
}

/**
 * Moves every workspace data key onto the keyring's current master key (ADR 0006), so a retired
 * master key can come off `BACKCAST_MASTER_KEY_PREVIOUS`. Each data key is unwrapped with the key
 * that wrapped it and wrapped again with the current one, under the same additional data; the data
 * key itself never changes, so ciphertexts, fingerprints and pseudonyms are untouched.
 *
 * Runs as backcast_system, whose `system_all` policy shows it every workspace's keys, in
 * transactions of `batchSize` rows. Safe to interrupt and to run again: a row is only ever replaced
 * by a wrapping of the same key that was checked to open first, and rows already current are left
 * alone. A data key whose master key isn't configured is skipped and counted, never changed.
 */
export async function rewrapWorkspaceKeys(
  client: pg.ClientBase,
  keyring: MasterKeyring,
  options: { batchSize?: number } = {},
): Promise<RewrapResult> {
  const batchSize = options.batchSize ?? 100;
  const current = keyring.currentId;
  let rewrapped = 0;
  const failed = new Map<string, RewrapResult["failed"][number]>();
  let after = null as { workspaceId: string; version: number } | null;

  for (;;) {
    await client.query("begin");
    try {
      // Keyset paging, so a skipped row is never read twice. The lock keeps a second run from
      // re-wrapping the same row at once; Postgres re-checks the filter after waiting for it.
      const { rows }: { rows: KeyRow[] } = await client.query<KeyRow>(
        `select workspace_id, version, master_key_id, wrapped_key from workspace_keys
         where master_key_id <> $1
           and ($2::uuid is null or (workspace_id, version) > ($2::uuid, $3::integer))
         order by workspace_id, version
         limit $4
         for update`,
        [current, after?.workspaceId ?? null, after?.version ?? 0, batchSize],
      );
      const last: KeyRow | undefined = rows.at(-1);
      if (!last) {
        await client.query("commit");
        break;
      }
      after = { workspaceId: last.workspace_id, version: last.version };

      for (const row of rows) {
        const aad = keyAad(row.workspace_id, row.version);
        let dataKey: Buffer;
        try {
          dataKey = await keyring.unwrap(row.master_key_id, row.wrapped_key, aad);
        } catch (error) {
          const reason = error instanceof MasterKeyError ? "not_configured" : "unreadable";
          const entry = failed.get(row.master_key_id) ?? {
            masterKeyId: row.master_key_id,
            count: 0,
            reason,
          };
          entry.count++;
          failed.set(row.master_key_id, entry);
          continue;
        }
        try {
          const { masterKeyId, wrapped } = await keyring.wrap(dataKey, aad);
          // A lost data key loses the data: prove the new wrapping opens to the same key first.
          const check = await keyring.unwrap(masterKeyId, wrapped, aad);
          const same = check.equals(dataKey);
          check.fill(0);
          if (!same) throw new Error("a re-wrapped data key did not open to the same key");
          const updated = await client.query(
            `update workspace_keys set master_key_id = $1, wrapped_key = $2
             where workspace_id = $3 and version = $4 and master_key_id = $5`,
            [masterKeyId, wrapped, row.workspace_id, row.version, row.master_key_id],
          );
          rewrapped += updated.rowCount ?? 0;
        } finally {
          dataKey.fill(0);
        }
      }
      await client.query("commit");
    } catch (error) {
      await client.query("rollback").catch(() => undefined);
      throw error;
    }
  }

  const { rows } = await client.query<{ n: string }>(
    "select count(*) as n from workspace_keys where master_key_id = $1",
    [current],
  );
  return { rewrapped, current: Number(rows[0]?.n ?? 0), failed: [...failed.values()] };
}
