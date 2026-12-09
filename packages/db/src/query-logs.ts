// The query API's log (ADR 0004): one row per authenticated query, in the key's workspace. It
// holds field names, outcome and timings, never the values asked for or answered.
import { randomUUID } from "node:crypto";
import { queryLogs } from "./schema/query-logs.ts";
import type { ScopedTx } from "./tenant.ts";

/** How long a query's log row is kept. */
export const QUERY_LOG_DAYS = 30;

export interface QueryLogEntry {
  keyId: string;
  clientId: string | null;
  status: number;
  errorCode: string | null;
  metrics: readonly string[];
  options: readonly string[];
  granularity: "day" | "week" | "month" | "total" | null;
  days: number | null;
  rowCount: number | null;
  durationMs: number;
}

export async function recordQuery(
  tx: ScopedTx,
  workspaceId: string,
  entry: QueryLogEntry,
): Promise<void> {
  await tx.insert(queryLogs).values({
    workspaceId,
    id: randomUUID(),
    keyId: entry.keyId,
    clientId: entry.clientId,
    status: entry.status,
    errorCode: entry.errorCode,
    metrics: [...entry.metrics],
    options: [...entry.options],
    granularity: entry.granularity,
    days: entry.days,
    rowCount: entry.rowCount,
    durationMs: Math.max(0, Math.round(entry.durationMs)),
  });
}
