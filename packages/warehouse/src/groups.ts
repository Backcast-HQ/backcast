import {
  ContractViolationError,
  isTimeZone,
  PermanentError,
  TransientError,
} from "@backcast/connectors-sdk";
import {
  erasedPseudonyms,
  KEPT_WHOLE,
  postgresError,
  rawRecords,
  scrubErased,
  type Connection,
  type ScopedTx,
} from "@backcast/db";
import { and, asc, eq, gte, inArray, sql } from "drizzle-orm";
import { getTableConfig, type PgColumn, type PgTable } from "drizzle-orm/pg-core";
import type { z } from "zod";
import { classifyLoadError, OUT_OF_RANGE } from "./errors.ts";
import { floorsNow } from "./retention.ts";
import { upsertDimension, type MapContext, type WhDimension } from "./wh.ts";

/**
 * A wh fact table restated by group rather than by window (Shopify's sales lines and orders):
 * partitioned by month on `report_date`, the day in the brand's reporting zone, and replaced a
 * whole group (an order) at a time on every day it touches.
 */
export type WhGroupTable = PgTable & {
  workspaceId: PgColumn;
  connectionId: PgColumn;
  reportDate: PgColumn;
};

/** A group mapping also knows the brand's reporting zone, which its rows' report dates use. */
export interface GroupMapContext extends MapContext {
  reportTz: string;
}

/**
 * How one group-restated stream's raw rows become wh rows. `group` is the table's column holding
 * the stream's `restateBy` value; a load deletes the groups it replaces by that column.
 */
export interface WhGroupMapping<Payload = unknown, Table extends WhGroupTable = WhGroupTable> {
  provider: string;
  stream: string;
  table: Table;
  group: PgColumn;
  payload: z.ZodType<Payload>;
  map: (row: Payload, ctx: GroupMapContext) => Table["$inferInsert"][];
  /**
   * Names the stream carries (a deal's pipeline and stage), upserted with each load. A group load
   * replaces records as they stand now, so its names are always the latest.
   */
  dimension?: WhDimension<Payload>;
}

export function defineWhGroupMapping<Payload, Table extends WhGroupTable>(
  mapping: WhGroupMapping<Payload, Table>,
): WhGroupMapping<Payload, Table> {
  return mapping;
}

export interface LoadWhGroupsOptions<Payload, Table extends WhGroupTable> {
  db: Connection;
  workspaceId: string;
  connectionId: string;
  stream: string;
  /** The groups to replace: the `restateBy` values a sync just landed, or every group to rebuild. */
  groups: readonly string[];
  runId: string;
  sourceTz: string;
  reportTz: string;
  mapping: WhGroupMapping<Payload, Table>;
  /**
   * Whether the groups were just landed, so their names are the newest: true after a sync, the
   * default. A rebuild of old groups passes false, so names read long ago fill gaps but never
   * overwrite newer ones.
   */
  namesAreLatest?: boolean;
  /**
   * The first day wh keeps (ADR 0025): only rows dated from it are deleted and inserted, so an old
   * order that changes today lands its new lines while its lines past the limit stay gone. Null
   * keeps everything. Defaults to the later of the wh and
   * raw limits' first days, two days clear of raw's (loadFloors), so no month raw can't refill is
   * cleared.
   */
  keepFrom?: string | null;
  /**
   * For a table kept whole: the first raw day read, so an older copy of a group past raw's limit
   * is left for the daily job. Defaults to raw's floor; null reads every raw row.
   */
  rawFrom?: string | null;
}

// Groups per statement: keeps parameter lists well inside Postgres's limit.
const GROUP_BATCH = 1000;
const INSERT_BATCH = 500;

/**
 * Rebuilds whole groups of a wh table from raw: for each group, read every raw row the stream holds
 * for it, map, then delete the group's wh rows on every date and insert, in one transaction. A
 * return dated today replaces an order's lines from months ago, and a change of reporting zone is
 * a reload of every group. Returns how many wh rows the groups now hold.
 */
export async function loadWhGroups<Payload, Table extends WhGroupTable>(
  opts: LoadWhGroupsOptions<Payload, Table>,
): Promise<number> {
  const { mapping } = opts;
  if (mapping.stream !== opts.stream) {
    throw new PermanentError(
      `the ${mapping.provider} mapping is for ${mapping.stream}, not ${opts.stream}`,
    );
  }
  for (const [which, zone] of [
    ["source", opts.sourceTz],
    ["reporting", opts.reportTz],
  ] as const) {
    if (!isTimeZone(zone))
      throw new PermanentError(`${opts.stream}: ${which} zone ${zone} is not a time zone`);
  }
  const groups = [...new Set(opts.groups)];
  if (groups.length === 0) return 0;
  const { schema, name } = getTableConfig(mapping.table);
  const qualified = `${schema ?? "public"}.${name}`;
  // A table kept whole (CRM deals) has no floor: every group lands, whatever its date.
  const keptWhole = KEPT_WHOLE.includes(qualified);
  const keep = keptWhole
    ? null
    : opts.keepFrom === undefined
      ? floorsNow().whGroups
      : opts.keepFrom;
  // A kept-whole table's groups are one raw row each, dated by the group's last change (HubSpot's
  // deals; any table added to KEPT_WHOLE must land its rows so too). A raw row past raw's floor is
  // then an older copy the daily job hasn't dropped yet: only the newer one is read.
  const rawFrom = keptWhole ? (opts.rawFrom === undefined ? floorsNow().raw : opts.rawFrom) : null;
  const kept = (rows: Table["$inferInsert"][]) =>
    keep === null
      ? rows
      : rows.filter((r) => ((r as Record<string, unknown>).reportDate as string) >= keep);
  const groupColumn = mapping.group.name;
  const groupProperty = groupKey(mapping);
  const ctx: GroupMapContext = {
    workspaceId: opts.workspaceId,
    connectionId: opts.connectionId,
    runId: opts.runId,
    sourceTz: opts.sourceTz,
    reportTz: opts.reportTz,
  };

  /** Reads and maps one batch of groups, checking every row the mapping returns. */
  const mapBatch = async (tx: ScopedTx, batch: string[]) => {
    const wanted = new Set(batch);
    const raws = await readGroups(tx, opts, batch, rawFrom);
    const payloads: Payload[] = [];
    const rows = raws.flatMap((raw) => {
      const parsed = mapping.payload.safeParse(raw.payload);
      if (!parsed.success) {
        const issue = parsed.error.issues[0];
        const where = issue?.path.length ? issue.path.join(".") : "the row";
        throw new ContractViolationError(
          `${opts.stream} rows on ${raw.date} don't match the ${mapping.provider} mapping: ${where} is ${issue?.code ?? "invalid"}`,
          { cause: parsed.error },
        );
      }
      let rows: Table["$inferInsert"][];
      try {
        rows = mapping.map(parsed.data, ctx);
      } catch (e) {
        throw new ContractViolationError(
          `the ${mapping.provider} ${opts.stream} mapping failed on a row dated ${raw.date}: ${(e as Error).message}`,
          { cause: e },
        );
      }
      for (const row of rows) {
        const r = row as Record<string, unknown>;
        if (r.workspaceId !== ctx.workspaceId || r.connectionId !== ctx.connectionId) {
          throw new ContractViolationError(
            `the ${mapping.provider} ${opts.stream} mapping returned a row for another workspace or connection`,
          );
        }
        if (!wanted.has(String(r[groupProperty]))) {
          throw new ContractViolationError(
            `the ${mapping.provider} ${opts.stream} mapping returned a row outside the ${groupColumn} groups being loaded`,
          );
        }
        if (typeof r.reportDate !== "string") {
          throw new ContractViolationError(
            `the ${mapping.provider} ${opts.stream} mapping returned a row with no report date`,
          );
        }
      }
      payloads.push(parsed.data);
      return rows;
    });
    return Object.assign(rows, { payloads, read: new Set(raws.map((r) => r.groupKey ?? "")) });
  };
  const reportDates = (rows: readonly Table["$inferInsert"][]) =>
    rows.map((r) => (r as Record<string, unknown>).reportDate as string);

  // First pass: map the groups to learn exactly which report dates they land on (two zones can be
  // over a day apart), then create those months' partitions in a short transaction of their own.
  let from: string | undefined;
  let to: string | undefined;
  await opts.db.tenant.withWorkspace(opts.workspaceId, async (tx) => {
    for (const batch of batches(groups)) {
      for (const d of reportDates(kept(await mapBatch(tx, batch)))) {
        if (from === undefined || d < from) from = d;
        if (to === undefined || d > to) to = d;
      }
    }
  });
  if (from === undefined || to === undefined) {
    // No raw rows for these groups: the load below only deletes.
  } else {
    try {
      await opts.db.tenant.withWorkspace(opts.workspaceId, (tx) =>
        tx.execute(
          sql`select ensure_month_partitions(${qualified}::regclass, ${from}::date, ${to}::date)`,
        ),
      );
    } catch (e) {
      if (postgresError(e)?.code === OUT_OF_RANGE) {
        throw new ContractViolationError(
          `${opts.stream}: rows dated ${from} to ${to} are outside what the warehouse holds`,
          { cause: e },
        );
      }
      throw e;
    }
  }
  const covered = (d: string) =>
    from !== undefined &&
    to !== undefined &&
    d.slice(0, 7) >= from.slice(0, 7) &&
    d.slice(0, 7) <= to.slice(0, 7);

  try {
    return await opts.db.tenant.withWorkspace(opts.workspaceId, async (tx) => {
      // Group loads and window loads of one connection into one table take turns.
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtextextended(${`wh:${opts.connectionId}:${qualified}`}, 0))`,
      );
      // A person erased at their request (ADR 0034) loads as nobody, even from raw read before the
      // erasure committed: taken before any row, so an erasure waits for this load, or it for one.
      const erased = await erasedPseudonyms(tx);
      let loaded = 0;
      for (const batch of batches(groups)) {
        const mapped = await mapBatch(tx, batch);
        // A table kept whole replaces only the groups raw holds from rawFrom on (a tombstone
        // counts): one whose change raw didn't keep, being past its floor, keeps its wh row
        // rather than lose it.
        const replacing = keptWhole ? batch.filter((g) => mapped.read.has(g)) : batch;
        if (replacing.length > 0) {
          await tx
            .delete(mapping.table)
            .where(
              and(
                eq(mapping.table.connectionId, opts.connectionId),
                inArray(mapping.group, replacing),
                keep === null ? undefined : gte(mapping.table.reportDate, keep),
              ),
            );
        }
        const values = kept(mapped).map((row) =>
          erased.size === 0 ? row : scrubErased(row as Record<string, unknown>, erased),
        ) as Table["$inferInsert"][];
        const outside = reportDates(values).find((d) => !covered(d));
        if (outside !== undefined) {
          // Raw changed between the passes (a sync landed a newer line): try again.
          throw new TransientError(
            `${opts.stream}: raw changed during the load (a row now lands on ${outside}); retry`,
          );
        }
        for (let i = 0; i < values.length; i += INSERT_BATCH) {
          await tx.insert(mapping.table).values(values.slice(i, i + INSERT_BATCH));
        }
        if (mapping.dimension) {
          // Names come from every row read, kept or not: a pipeline's stages are named the same.
          await upsertDimension(tx, mapping.dimension, mapped.payloads, ctx, {
            label: `${mapping.provider} ${mapping.stream}`,
            namesAreLatest: opts.namesAreLatest ?? true,
          });
        }
        loaded += values.length;
      }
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

/** The Drizzle property name of the mapping's group column, to read it from a mapped row. */
function groupKey(mapping: { table: PgTable; group: PgColumn }): string {
  const found = Object.entries(mapping.table).find(([, value]) => value === mapping.group);
  if (!found)
    throw new PermanentError(`${mapping.group.name} is not a column of the mapping's table`);
  return found[0];
}

function batches(groups: readonly string[]): string[][] {
  const out: string[][] = [];
  for (let i = 0; i < groups.length; i += GROUP_BATCH) out.push(groups.slice(i, i + GROUP_BATCH));
  return out;
}

function readGroups(
  tx: ScopedTx,
  opts: { connectionId: string; stream: string },
  groups: string[],
  rawFrom: string | null,
) {
  return tx
    .select({ date: rawRecords.date, groupKey: rawRecords.groupKey, payload: rawRecords.payload })
    .from(rawRecords)
    .where(
      and(
        eq(rawRecords.connectionId, opts.connectionId),
        eq(rawRecords.stream, opts.stream),
        inArray(rawRecords.groupKey, groups),
        rawFrom === null ? undefined : gte(rawRecords.date, rawFrom),
      ),
    )
    .orderBy(asc(rawRecords.date), asc(rawRecords.rowKey));
}
