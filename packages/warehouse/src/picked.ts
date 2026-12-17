// Where picked fields land (ADR 0044, Decision 3): raw.records, as every stream's rows do, and
// wh.picked_daily, the long table the semantic layer reads, replaced together per pick and window
// in one transaction. A pick's raw rows carry its key as their group, so one pick's rows are
// replaced without touching another's.
import {
  ContractViolationError,
  PermanentError,
  PICKED_STREAM,
  type DateWindow,
  type PickedDestination,
} from "@backcast/connectors-sdk";
import { pickedDaily, postgresError, rawRecords, rowKey, type Connection } from "@backcast/db";
import { and, between, count, eq, inArray, sql } from "drizzle-orm";
import { MISSING_CONNECTION, OUT_OF_RANGE, ROW_ERRORS } from "./errors.ts";
import { floorsNow } from "./retention.ts";

export interface PickedDestinationOptions {
  db: Connection;
  workspaceId: string;
  /** This sync run, stamped on every row it lands. */
  runId: string;
  /** The zone the picked rows' days are in: the families' base streams' zone. */
  sourceTz: string;
  /** The first day raw keeps (ADR 0025); defaults to the retention setting. `wh` keeps all. */
  keepFrom?: string | null;
}

const INSERT_BATCH = 500;
// raw.records keys its group in at most 1,000 bytes.
const MAX_PICK_KEY_BYTES = 1000;

/** The SDK's PickedDestination over raw.records and wh.picked_daily. */
export function pickedDestination(opts: PickedDestinationOptions): PickedDestination {
  const keepFrom = () => (opts.keepFrom === undefined ? floorsNow().raw : opts.keepFrom);
  const inWorkspace = <T>(fn: Parameters<Connection["tenant"]["withWorkspace"]>[1]) =>
    opts.db.tenant.withWorkspace(opts.workspaceId, fn) as Promise<T>;

  const ensurePartitions = async (from: string, to: string) => {
    try {
      await inWorkspace(async (tx) => {
        await tx.execute(
          sql`select ensure_month_partitions('wh.picked_daily'::regclass, ${from}::date, ${to}::date)`,
        );
        const keep = keepFrom();
        if (keep === null || to >= keep) {
          const rawFrom = keep !== null && from < keep ? keep : from;
          await tx.execute(
            sql`select ensure_month_partitions('raw.records'::regclass, ${rawFrom}::date, ${to}::date)`,
          );
        }
      });
    } catch (e) {
      if (postgresError(e)?.code === OUT_OF_RANGE) {
        throw new ContractViolationError(
          `picked rows dated ${from} to ${to} are outside what the warehouse holds`,
          { cause: e },
        );
      }
      throw e;
    }
  };

  return {
    async countPicked(connectionId: string, window: DateWindow, picks: readonly string[]) {
      if (picks.length === 0) return 0;
      const [row] = await inWorkspace<{ n: number }[]>((tx) =>
        tx
          .select({ n: count() })
          .from(pickedDaily)
          .where(
            and(
              eq(pickedDaily.connectionId, connectionId),
              inArray(pickedDaily.pickKey, [...picks]),
              between(pickedDaily.date, window.from, window.to),
            ),
          ),
      );
      return row?.n ?? 0;
    },

    async replacePicked(connectionId, window, picks, rows) {
      if (picks.length === 0) return;
      for (const pick of picks) {
        if (Buffer.byteLength(pick) > MAX_PICK_KEY_BYTES) {
          throw new ContractViolationError(`a pick key is over ${MAX_PICK_KEY_BYTES} bytes`);
        }
      }
      const outside = rows.filter((r) => !picks.includes(r.pick));
      if (outside.length > 0) {
        throw new ContractViolationError(`${outside.length} picked rows belong to other picks`);
      }
      const dates = rows.map((r) => r.date).sort();
      const from = dates[0] !== undefined && dates[0] < window.from ? dates[0] : window.from;
      await ensurePartitions(from, window.to);
      const keep = keepFrom();
      const facts = rows.map((r) => ({
        workspaceId: opts.workspaceId,
        connectionId,
        date: r.date,
        period: r.period,
        pickKey: r.pick,
        dims: r.dims,
        dimsKey: r.dimsKey,
        folded: r.folded,
        metric: r.metric,
        amount: r.amount,
        currency: r.currency,
        sourceTz: opts.sourceTz,
        runId: opts.runId,
      }));
      const raw = rows
        .filter((r) => keep === null || r.date >= keep)
        .map((r) => ({
          workspaceId: opts.workspaceId,
          connectionId,
          stream: PICKED_STREAM,
          date: r.date,
          rowKey: rowKey([r.pick, r.period, r.dimsKey, r.metric]),
          groupKey: r.pick,
          payload: r as unknown as Record<string, unknown>,
          runId: opts.runId,
        }));
      try {
        await inWorkspace(async (tx) => {
          // One pick set's load at a time per connection, so overlapping runs can't collide.
          await tx.execute(
            sql`select pg_advisory_xact_lock(hashtextextended(${`raw:${connectionId}:${PICKED_STREAM}`}, 0))`,
          );
          await tx
            .delete(pickedDaily)
            .where(
              and(
                eq(pickedDaily.connectionId, connectionId),
                inArray(pickedDaily.pickKey, [...picks]),
                between(pickedDaily.date, from, window.to),
              ),
            );
          await tx
            .delete(rawRecords)
            .where(
              and(
                eq(rawRecords.connectionId, connectionId),
                eq(rawRecords.stream, PICKED_STREAM),
                inArray(rawRecords.groupKey, [...picks]),
                between(rawRecords.date, from, window.to),
              ),
            );
          for (let i = 0; i < facts.length; i += INSERT_BATCH) {
            await tx.insert(pickedDaily).values(facts.slice(i, i + INSERT_BATCH));
          }
          for (let i = 0; i < raw.length; i += INSERT_BATCH) {
            await tx.insert(rawRecords).values(raw.slice(i, i + INSERT_BATCH));
          }
        });
      } catch (e) {
        const pg = postgresError(e);
        if (pg?.code === MISSING_CONNECTION) {
          throw new PermanentError(`picked fields: connection ${connectionId} is not here`, {
            cause: e,
          });
        }
        if (pg?.code && ROW_ERRORS.has(pg.code)) {
          throw new ContractViolationError(
            `picked fields: rows rejected by the warehouse (${pg.message})`,
            { cause: e },
          );
        }
        throw e;
      }
    },
  };
}
