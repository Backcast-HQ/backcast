import { ContractViolationError, PermanentError, type DateWindow } from "@backcast/connectors-sdk";
import { postgresError, rawRecords, type Connection, type ScopedTx } from "@backcast/db";
import { and, asc, between, eq, gt, sql } from "drizzle-orm";
import { getTableConfig, type PgColumn, type PgTable } from "drizzle-orm/pg-core";
import type { z } from "zod";
import { classifyLoadError, OUT_OF_RANGE } from "./errors.ts";
import { floorsNow } from "./retention.ts";

/**
 * A daily wh fact table: partitioned by month on `date`, one connection's rows per window. The
 * Shopify tables, keyed on `report_date` and restated by order, get their own load.
 */
export type WhDailyTable = PgTable & {
  workspaceId: PgColumn;
  connectionId: PgColumn;
  date: PgColumn;
};

/** A period table's periods: ad reach's weeks and months, organic reach's days and 28 days too. */
export type WhPeriod = "day" | "week" | "days_28" | "month";

/** What a mapping knows about the row it is mapping beyond the payload. */
export interface MapContext {
  workspaceId: string;
  connectionId: string;
  runId: string;
  /** The connection's account time zone: the zone a platform's day is in. */
  sourceTz: string;
}

/** A wh dimension table (campaign or action names), keyed per connection by the platform's id. */
export type WhDimensionTable = PgTable & { workspaceId: PgColumn; connectionId: PgColumn };

/**
 * The names a stream carries alongside its facts, upserted into a dimension table by `key` (the
 * table's primary key) so a rename applies to all history. The latest row in the window wins.
 */
export interface WhDimension<Payload, Dim extends WhDimensionTable = WhDimensionTable> {
  table: Dim;
  key: readonly PgColumn[];
  map: (row: Payload, ctx: MapContext) => Dim["$inferInsert"][];
}

/**
 * How one connector stream's raw rows become rows of a wh fact table. Mappings live in
 * `src/mappings/<provider>.ts`, one per provider, and connectors never import them: a connector
 * only lands rows through the SDK. `payload` checks each raw row before it is mapped, so a stream
 * whose shape has drifted from its mapping fails loudly instead of loading wrong numbers.
 */
export interface WhMapping<Payload = unknown, Table extends WhDailyTable = WhDailyTable> {
  provider: string;
  stream: string;
  table: Table;
  payload: z.ZodType<Payload>;
  /**
   * One raw row to zero or more wh rows. Amounts stay exact decimal strings. Rows must carry the
   * context's workspace and connection, and a date inside the window being loaded.
   */
  map: (row: Payload, ctx: MapContext) => Table["$inferInsert"][];
  /** Names the stream carries, upserted in the same transaction as the facts. */
  dimension?: WhDimension<Payload>;
  /**
   * For a period table (wh.ad_reach, wh.social_reach): the period this stream lands, which its
   * rows carry in the table's `period` column. A load restates only that period's rows, so a
   * platform's week stream and month stream share the table without clearing each other's.
   */
  period?: WhPeriod;
  /**
   * Runs in the load's transaction once its rows are in, for facts derived from this table's:
   * organic social's folded `(other)` rows, recomputed from restated totals (ADR 0022). Gets the
   * window as loaded (after retention clipped it).
   */
  afterLoad?: (
    tx: ScopedTx,
    load: { connectionId: string; window: DateWindow; runId: string },
  ) => Promise<void>;
}

/**
 * Each wh table is fed by exactly one stream per provider: a load replaces a connection's whole
 * window (or whole groups) in the table, so a second stream into the same table would erase the
 * first. Call this on the full list of window and group mappings together (the worker does at
 * startup, and each mapping file's test does).
 */
export function checkWhMappings(
  mappings: readonly {
    provider: string;
    stream: string;
    table: PgTable;
    period?: string | undefined;
  }[],
): void {
  const seen = new Map<string, string>();
  for (const m of mappings) {
    const { schema, name } = getTableConfig(m.table);
    // A period table's streams each name their period, and only a period table's do: a stream
    // without one would clear every period's rows when it loads.
    const periodTable = getTableConfig(m.table).columns.some((c) => c.name === "period");
    if (periodTable !== (m.period !== undefined)) {
      throw new Error(
        periodTable
          ? `${m.provider} ${m.stream} loads the period table ${schema ?? "public"}.${name} without naming its period`
          : `${m.provider} ${m.stream} names a period, but ${schema ?? "public"}.${name} has none`,
      );
    }
    // A period table takes one stream per provider and period.
    const key = `${m.provider}\u0000${schema ?? "public"}.${name}\u0000${m.period ?? ""}`;
    const other = seen.get(key);
    if (other !== undefined) {
      throw new Error(
        `${m.provider} maps both ${other} and ${m.stream} into ${schema ?? "public"}.${name}: a table takes one stream per provider`,
      );
    }
    seen.set(key, m.stream);
  }
}

/** Ties a mapping's payload and table types together; use it to declare each mapping. */
export function defineWhMapping<Payload, Table extends WhDailyTable>(
  mapping: WhMapping<Payload, Table>,
): WhMapping<Payload, Table> {
  return mapping;
}

export interface LoadWhOptions<Payload = unknown, Table extends WhDailyTable = WhDailyTable> {
  db: Connection;
  workspaceId: string;
  connectionId: string;
  stream: string;
  window: DateWindow;
  runId: string;
  sourceTz: string;
  mapping: WhMapping<Payload, Table>;
  /**
   * The first day wh keeps (ADR 0025): the window is clipped to start there, and a window entirely
   * before it loads nothing. Null keeps everything. Defaults to the later of the wh and
   * raw limits' first days (loadFloors): a window raw can't refill is never cleared.
   */
  keepFrom?: string | null;
}

const INSERT_BATCH = 500;
// Raw rows per read: a backfill's window is read and mapped a page at a time, not all at once.
const READ_PAGE = 5000;

/**
 * Rebuilds one connection's wh rows for a window from what raw holds for that stream: read raw,
 * map, then delete the window in the wh table and insert, in one transaction (ADR 0002). Running
 * it twice gives the same rows, and running it after a stream's mapping changes replays history
 * from raw without calling the platform. Returns how many wh rows the window now holds.
 */
export async function loadWh<Payload, Table extends WhDailyTable>(
  input: LoadWhOptions<Payload, Table>,
): Promise<number> {
  const mapping = input.mapping;
  if (input.window.from > input.window.to) {
    throw new PermanentError(
      `${input.stream}: window ${input.window.from} to ${input.window.to} is backwards`,
    );
  }
  // Never a row for a month past the retention limit, so no dropped month comes back (ADR 0025).
  const keep = input.keepFrom === undefined ? floorsNow().wh : input.keepFrom;
  if (keep !== null && input.window.to < keep) return 0;
  const opts =
    keep !== null && input.window.from < keep
      ? { ...input, window: { ...input.window, from: keep } }
      : input;
  if (mapping.stream !== opts.stream) {
    throw new PermanentError(
      `the ${mapping.provider} mapping is for ${mapping.stream}, not ${opts.stream}`,
    );
  }
  const { schema, name } = getTableConfig(mapping.table);
  const qualified = `${schema ?? "public"}.${name}`;
  const periodColumn = mapping.period
    ? (mapping.table as unknown as { period?: PgColumn }).period
    : undefined;
  if (mapping.period && !periodColumn) {
    throw new PermanentError(`${qualified} has no period column for ${mapping.stream}`);
  }
  const samePeriod = periodColumn && mapping.period ? eq(periodColumn, mapping.period) : undefined;
  const ctx: MapContext = {
    workspaceId: opts.workspaceId,
    connectionId: opts.connectionId,
    runId: opts.runId,
    sourceTz: opts.sourceTz,
  };

  try {
    await opts.db.tenant.withWorkspace(opts.workspaceId, (tx) =>
      tx.execute(
        sql`select ensure_month_partitions(${qualified}::regclass, ${opts.window.from}::date, ${opts.window.to}::date)`,
      ),
    );
  } catch (e) {
    if (postgresError(e)?.code === OUT_OF_RANGE) {
      throw new ContractViolationError(
        `${opts.stream}: ${opts.window.from} to ${opts.window.to} is outside what the warehouse holds`,
        { cause: e },
      );
    }
    throw e;
  }

  try {
    return await opts.db.tenant.withWorkspace(opts.workspaceId, async (tx) => {
      // Loads of one connection into one table take turns, as raw loads do.
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtextextended(${`wh:${opts.connectionId}:${qualified}`}, 0))`,
      );
      await tx
        .delete(mapping.table)
        .where(
          and(
            eq(mapping.table.connectionId, opts.connectionId),
            between(mapping.table.date, opts.window.from, opts.window.to),
            samePeriod,
          ),
        );
      let loaded = 0;
      // A window older than facts already loaded (a restatement or replay) only adds names it
      // hasn't seen: the newer load's names stay.
      const newer = await tx
        .select({ one: sql`1` })
        .from(mapping.table as WhDailyTable)
        .where(
          and(
            eq(mapping.table.connectionId, opts.connectionId),
            gt(mapping.table.date, opts.window.to),
            samePeriod,
          ),
        )
        .limit(1);
      const namesAreLatest = newer.length === 0;
      let after: { date: string; rowKey: string } | undefined;
      for (;;) {
        const page = await readRaw(tx, opts, after);
        const mapped = page.map((raw) => mapRow(mapping, raw, ctx, opts));
        const values = mapped.flatMap((m) => m.rows);
        if (mapping.dimension) {
          await upsertDimension(
            tx,
            mapping.dimension,
            mapped.map((m) => m.payload),
            ctx,
            {
              label: `${mapping.provider} ${mapping.stream}`,
              namesAreLatest,
            },
          );
        }
        for (let i = 0; i < values.length; i += INSERT_BATCH) {
          await tx.insert(mapping.table).values(values.slice(i, i + INSERT_BATCH));
        }
        loaded += values.length;
        const last = page.at(-1);
        if (page.length < READ_PAGE || last === undefined) break;
        after = { date: last.date, rowKey: last.rowKey };
      }
      await mapping.afterLoad?.(tx, {
        connectionId: opts.connectionId,
        window: opts.window,
        runId: opts.runId,
      });
      return loaded;
    });
  } catch (e) {
    throw classifyLoadError(e, {
      stream: opts.stream,
      connectionId: opts.connectionId,
      table: qualified,
    });
  }
}

interface RawRow {
  date: string;
  rowKey: string;
  payload: Record<string, unknown>;
}

/** One page of the window's raw rows, in (date, row key) order, after the last row seen. */
function readRaw(
  tx: ScopedTx,
  opts: { connectionId: string; stream: string; window: DateWindow },
  after: { date: string; rowKey: string } | undefined,
): Promise<RawRow[]> {
  return tx
    .select({ date: rawRecords.date, rowKey: rawRecords.rowKey, payload: rawRecords.payload })
    .from(rawRecords)
    .where(
      and(
        eq(rawRecords.connectionId, opts.connectionId),
        eq(rawRecords.stream, opts.stream),
        between(rawRecords.date, opts.window.from, opts.window.to),
        after === undefined
          ? undefined
          : sql`(${rawRecords.date}, ${rawRecords.rowKey}) > (${after.date}::date, ${after.rowKey})`,
      ),
    )
    .orderBy(asc(rawRecords.date), asc(rawRecords.rowKey))
    .limit(READ_PAGE);
}

/** Checks a raw row against its mapping, maps it, and checks what the mapping returned. */
function mapRow<Payload, Table extends WhDailyTable>(
  mapping: WhMapping<Payload, Table>,
  raw: RawRow,
  ctx: MapContext,
  opts: { stream: string; window: DateWindow },
): { payload: Payload; rows: Table["$inferInsert"][] } {
  const parsed = mapping.payload.safeParse(raw.payload);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const where = issue?.path.length ? issue.path.join(".") : "the row";
    throw new ContractViolationError(
      `${opts.stream} rows on ${raw.date} don't match the ${mapping.provider} mapping: ${where} is ${issue?.code ?? "invalid"}`,
      { cause: parsed.error },
    );
  }
  const rows = mapping.map(parsed.data, ctx);
  for (const row of rows) {
    const r = row as Record<string, unknown>;
    if (r.workspaceId !== ctx.workspaceId || r.connectionId !== ctx.connectionId) {
      throw new ContractViolationError(
        `the ${mapping.provider} ${opts.stream} mapping returned a row for another workspace or connection`,
      );
    }
    if (mapping.period && r.period !== mapping.period) {
      throw new ContractViolationError(
        `the ${mapping.provider} ${opts.stream} mapping returned a ${String(r.period)} row for its ${mapping.period} stream`,
      );
    }
    if (typeof r.date !== "string" || r.date < opts.window.from || r.date > opts.window.to) {
      throw new ContractViolationError(
        `the ${mapping.provider} ${opts.stream} mapping dated a row ${String(r.date)}, outside ${opts.window.from} to ${opts.window.to}`,
      );
    }
  }
  return { payload: parsed.data, rows };
}

/**
 * Upserts the names one page of rows carries; within the page, the latest row wins. A value the
 * row leaves out (null) keeps what the table holds. When the window is older than facts already
 * loaded, only names not yet known are added.
 */
export async function upsertDimension<Payload>(
  tx: ScopedTx,
  dimension: WhDimension<Payload>,
  payloads: readonly Payload[],
  ctx: MapContext,
  opts: { label: string; namesAreLatest: boolean },
): Promise<void> {
  const keyProps = dimension.key.map((column) => propertyOf(dimension.table, column));
  const latest = new Map<string, Record<string, unknown>>();
  for (const payload of payloads) {
    for (const row of dimension.map(payload, ctx) as Record<string, unknown>[]) {
      if (row.workspaceId !== ctx.workspaceId || row.connectionId !== ctx.connectionId) {
        throw new ContractViolationError(
          `the ${opts.label} dimension returned a row for another workspace or connection`,
        );
      }
      // Later rows win field by field; a value a row leaves out keeps the earlier one.
      const key = JSON.stringify(keyProps.map((k) => row[k]));
      const known = Object.entries(row).filter(([, v]) => v !== null && v !== undefined);
      latest.set(key, { ...latest.get(key), ...Object.fromEntries(known) });
    }
  }
  const rows = [...latest.values()];
  if (rows.length === 0) return;
  const { name, schema } = getTableConfig(dimension.table);
  const qualified = `"${schema ?? "public"}"."${name}"`;
  const updated = [...new Set(rows.flatMap((r) => Object.keys(r)))].filter(
    (prop) => !keyProps.includes(prop),
  );
  const set = Object.fromEntries(
    updated.map((prop) => {
      const column = propertyColumn(dimension.table, prop);
      return [prop, sql.raw(`coalesce(excluded."${column.name}", ${qualified}."${column.name}")`)];
    }),
  );
  for (let i = 0; i < rows.length; i += INSERT_BATCH) {
    const insert = tx
      .insert(dimension.table)
      .values(rows.slice(i, i + INSERT_BATCH) as WhDimensionTable["$inferInsert"][]);
    await (opts.namesAreLatest
      ? insert.onConflictDoUpdate({ target: [...dimension.key], set })
      : insert.onConflictDoNothing({ target: [...dimension.key] }));
  }
}

/** The column behind a Drizzle property name of a table. */
function propertyColumn(table: PgTable, prop: string): PgColumn {
  const column = (table as unknown as Record<string, unknown>)[prop];
  if (!getTableConfig(table).columns.includes(column as PgColumn)) {
    throw new PermanentError(`${prop} is not a column of the dimension table`);
  }
  return column as PgColumn;
}

/** The Drizzle property name of a table's column. */
function propertyOf(table: PgTable, column: PgColumn): string {
  const found = Object.entries(table).find(([, value]) => value === column);
  if (!found) throw new PermanentError(`${column.name} is not a column of the table`);
  return found[0];
}
