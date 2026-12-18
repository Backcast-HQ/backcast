import {
  ContractViolationError,
  PermanentError,
  type BaseRow,
  type DateWindow,
  type Destination,
  type StreamDefinition,
} from "@backcast/connectors-sdk";
import {
  erasedPseudonyms,
  postgresError,
  rawRecords,
  rowKey,
  scrubErased,
  type Connection,
} from "@backcast/db";
import { MISSING_CONNECTION, OUT_OF_RANGE, ROW_ERRORS } from "./errors.ts";
import { and, between, count, eq, gte, inArray, sql } from "drizzle-orm";
import { liveIdsDestination } from "./live-ids.ts";
import { floorsNow } from "./retention.ts";

/** What the raw load needs to know about a stream: its key, and its group if it restates by one. */
export type RawStream = Pick<StreamDefinition, "name" | "key" | "restateBy">;

export interface RawDestinationOptions {
  db: Connection;
  workspaceId: string;
  /** This sync run, stamped on every row it lands. */
  runId: string;
  /** The connector's streams. A write to a stream not listed is a contract violation. */
  streams: readonly RawStream[];
  /**
   * The first day raw keeps (ADR 0025): rows dated before it aren't landed and no partition is made
   * for them, so a month the retention job dropped never comes back. Null keeps everything.
   * Defaults to BACKCAST_RAW_RETENTION_MONTHS, worked out at each write.
   */
  keepFrom?: string | null;
  /**
   * The connection's provider, for live-id passes (ADR 0041): a pass compares and deletes in the
   * stream's wh group table too, so a destination without it refuses to list.
   */
  provider?: string;
}

// Rows per insert statement: 8 parameters each keeps a batch well under Postgres's 65,535.
const INSERT_BATCH = 500;
const GROUP_BATCH = 5000;

// Keys are checked in bytes as well as characters: a btree entry tops out near 2,700 bytes.
const MAX_ROW_KEY_BYTES = 2000;
const MAX_GROUP_KEY_BYTES = 1000;

/**
 * The SDK's Destination over `raw.records` (ADR 0002): every write is delete-and-insert in one
 * transaction, scoped to the workspace by RLS. Partitions for the dates written are created first,
 * in a short transaction of their own, so a backfill never holds a lock on the parent.
 */
export function rawDestination(opts: RawDestinationOptions): Destination {
  const streams = new Map(opts.streams.map((s) => [s.name, s]));
  const keepFrom = () => (opts.keepFrom === undefined ? floorsNow().raw : opts.keepFrom);
  const inWorkspace = <T>(fn: Parameters<Connection["tenant"]["withWorkspace"]>[1]) =>
    opts.db.tenant.withWorkspace(opts.workspaceId, fn) as Promise<T>;

  const streamNamed = (name: string): RawStream => {
    const stream = streams.get(name);
    if (!stream) throw new ContractViolationError(`no stream named ${name} on this connector`);
    return stream;
  };

  const records = (connectionId: string, stream: RawStream, rows: readonly BaseRow[]) =>
    rows.map((row) => {
      const fields = row as unknown as Record<string, unknown>;
      let key: string;
      try {
        key = rowKey(
          stream.key.map((column) => {
            const value = fields[column];
            if (typeof value !== "string" && typeof value !== "number") {
              throw new Error(
                `key column ${column} is ${value === undefined ? "missing" : "not a string or number"}`,
              );
            }
            return value;
          }),
        );
      } catch (e) {
        throw new ContractViolationError(`${stream.name}: ${(e as Error).message}`);
      }
      if (Buffer.byteLength(key) > MAX_ROW_KEY_BYTES) {
        throw new ContractViolationError(
          `${stream.name}: a row key is over ${MAX_ROW_KEY_BYTES} bytes`,
        );
      }
      const group = stream.restateBy === undefined ? null : fields[stream.restateBy];
      if (
        group !== null &&
        group !== undefined &&
        Buffer.byteLength(String(group)) > MAX_GROUP_KEY_BYTES
      ) {
        throw new ContractViolationError(
          `${stream.name}: a ${stream.restateBy} value is over ${MAX_GROUP_KEY_BYTES} bytes`,
        );
      }
      return {
        workspaceId: opts.workspaceId,
        connectionId,
        stream: stream.name,
        date: row.date,
        rowKey: key,
        groupKey: group === null || group === undefined ? null : String(group),
        payload: fields,
        runId: opts.runId,
      };
    });

  /** Creates the month partitions covering `dates`, outside the load's transaction. */
  const ensurePartitions = async (dates: readonly string[]) => {
    if (dates.length === 0) return;
    const sorted = [...dates].sort();
    try {
      await inWorkspace(async (tx) =>
        tx.execute(
          sql`select ensure_month_partitions('raw.records'::regclass, ${sorted[0]}::date, ${sorted.at(-1)}::date)`,
        ),
      );
    } catch (e) {
      if (postgresError(e)?.code === OUT_OF_RANGE) {
        throw new ContractViolationError(
          `rows dated ${sorted[0]} to ${sorted.at(-1)} are outside what the warehouse holds`,
          { cause: e },
        );
      }
      throw e;
    }
  };

  /**
   * Runs a load, turning errors caused by the rows into ContractViolationError. Loads of one
   * connection and stream take turns on a transaction lock, so overlapping runs (a backfill and an
   * incremental sync) can't both delete and then collide on insert.
   */
  type Tx = Parameters<Parameters<Connection["tenant"]["withWorkspace"]>[1]>[0];
  const load = async (
    connectionId: string,
    stream: string,
    fn: (tx: Tx, erased: ReadonlySet<string>) => Promise<void>,
  ) => {
    try {
      await inWorkspace(async (tx) => {
        await tx.execute(
          sql`select pg_advisory_xact_lock(hashtextextended(${`raw:${connectionId}:${stream}`}, 0))`,
        );
        // Before any row is touched, so an erasure (which locks first, then rows) can't deadlock.
        await fn(tx, await erasedPseudonyms(tx));
      });
    } catch (e) {
      const pg = postgresError(e);
      if (pg?.code === MISSING_CONNECTION) {
        throw new PermanentError(`${stream}: connection ${connectionId} is not in this workspace`, {
          cause: e,
        });
      }
      if (pg?.code && ROW_ERRORS.has(pg.code)) {
        throw new ContractViolationError(
          `${stream}: rows rejected by the warehouse (${pg.message})`,
          {
            cause: e,
          },
        );
      }
      throw e;
    }
  };

  const insert = async (
    tx: Tx,
    values: ReturnType<typeof records>,
    erased: ReadonlySet<string>,
  ) => {
    // A person erased at their request (ADR 0034) lands as nobody: the warehouse loads from here.
    const landed =
      erased.size === 0
        ? values
        : values.map((v) => ({ ...v, payload: scrubErased(v.payload, erased) }));
    for (let i = 0; i < landed.length; i += INSERT_BATCH) {
      await tx.insert(rawRecords).values(landed.slice(i, i + INSERT_BATCH));
    }
  };

  const noProvider = async (): Promise<never> => {
    throw new PermanentError("a live-id pass needs the connection's provider");
  };
  const liveIds = opts.provider
    ? liveIdsDestination({
        db: opts.db,
        workspaceId: opts.workspaceId,
        provider: opts.provider,
        streams: opts.streams,
      })
    : {
        beginLiveIds: noProvider,
        stageLiveIds: noProvider,
        reconcileLiveIds: noProvider,
        abandonLiveIds: noProvider,
      };

  return {
    ...liveIds,
    async countRows(connectionId: string, stream: string, window: DateWindow): Promise<number> {
      const [row] = await inWorkspace<{ n: number }[]>((tx) =>
        tx
          .select({ n: count() })
          .from(rawRecords)
          .where(
            and(
              eq(rawRecords.connectionId, connectionId),
              eq(rawRecords.stream, streamNamed(stream).name),
              between(rawRecords.date, window.from, window.to),
            ),
          ),
      );
      return row?.n ?? 0;
    },

    async replaceWindow(connectionId, streamName, fetched, rows) {
      const stream = streamNamed(streamName);
      const keep = keepFrom();
      // A window entirely past the limit lands nothing; one across it lands its kept days only.
      if (keep !== null && fetched.to < keep) return;
      const window = keep !== null && fetched.from < keep ? { ...fetched, from: keep } : fetched;
      const values = records(connectionId, stream, rows).filter(
        (v) => keep === null || v.date >= keep,
      );
      await ensurePartitions([window.from, window.to, ...values.map((v) => v.date)]);
      await load(connectionId, stream.name, async (tx, erased) => {
        await tx
          .delete(rawRecords)
          .where(
            and(
              eq(rawRecords.connectionId, connectionId),
              eq(rawRecords.stream, stream.name),
              between(rawRecords.date, window.from, window.to),
            ),
          );
        await insert(tx, values, erased);
      });
    },

    async replaceGroups(connectionId, streamName, column, groups, rows) {
      const stream = streamNamed(streamName);
      if (stream.restateBy !== column) {
        throw new ContractViolationError(
          `${stream.name} restates by ${stream.restateBy ?? "date"}, not by ${column}`,
        );
      }
      const all = records(connectionId, stream, rows);
      const replacing = new Set(groups);
      const outside = all.filter((v) => !replacing.has(v.groupKey ?? ""));
      if (outside.length > 0) {
        throw new ContractViolationError(
          `${stream.name}: ${outside.length} rows belong to groups not being replaced`,
        );
      }
      // Only the kept days of each group are replaced; days past the limit are the job's to drop.
      const keep = keepFrom();
      const values = keep === null ? all : all.filter((v) => v.date >= keep);
      await ensurePartitions(values.map((v) => v.date));
      await load(connectionId, stream.name, async (tx, erased) => {
        for (let i = 0; i < groups.length; i += GROUP_BATCH) {
          await tx
            .delete(rawRecords)
            .where(
              and(
                eq(rawRecords.connectionId, connectionId),
                eq(rawRecords.stream, stream.name),
                inArray(rawRecords.groupKey, groups.slice(i, i + GROUP_BATCH)),
                keep === null ? undefined : gte(rawRecords.date, keep),
              ),
            );
        }
        await insert(tx, values, erased);
      });
    },
  };
}
