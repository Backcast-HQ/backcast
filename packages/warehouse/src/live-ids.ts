// Restating a record stream against its live ids (ADR 0041): a listing stages every id the platform
// still has, a batch at a time in short transactions, and the comparison deletes the groups the
// stream holds that the listing left out, or holds the pass for a person to release.
import {
  checkLiveIds,
  ContractViolationError,
  PermanentError,
  type LiveIdsOutcome,
} from "@backcast/connectors-sdk";
import {
  postgresError,
  rawLiveIdListings,
  rawLiveIds,
  rawRecords,
  type Connection,
  type ScopedTx,
} from "@backcast/db";
import { and, eq, inArray, sql } from "drizzle-orm";
import { getTableConfig } from "drizzle-orm/pg-core";
import { MISSING_CONNECTION } from "./errors.ts";
import { groupTableFor } from "./mappings/index.ts";
import type { RawStream } from "./raw.ts";

export interface LiveIdsOptions {
  db: Connection;
  workspaceId: string;
  /** The connection's provider, to find the stream's wh group table. */
  provider: string;
  streams: readonly RawStream[];
}

// Ids per insert: three parameters each.
const STAGE_BATCH = 5000;
// Groups per delete, as group loads do.
const DELETE_BATCH = 1000;
// As raw's group keys: a btree entry tops out near 2,700 bytes.
const MAX_ID_BYTES = 1000;

/** The four live-id methods of the SDK's Destination, over raw.records and the wh group table. */
export function liveIdsDestination(opts: LiveIdsOptions) {
  const streams = new Map(opts.streams.map((s) => [s.name, s]));
  const inWorkspace = <T>(fn: (tx: ScopedTx) => Promise<T>) =>
    opts.db.tenant.withWorkspace(opts.workspaceId, fn) as Promise<T>;

  const restated = (name: string): RawStream & { restateBy: string } => {
    const stream = streams.get(name);
    if (!stream) throw new ContractViolationError(`no stream named ${name} on this connector`);
    if (stream.restateBy === undefined) {
      throw new ContractViolationError(`${name} doesn't restate by group, so it has no live ids`);
    }
    return { ...stream, restateBy: stream.restateBy };
  };

  const listingOf = async (tx: ScopedTx, listingId: string) => {
    const [listing] = await tx
      .select()
      .from(rawLiveIdListings)
      .where(eq(rawLiveIdListings.id, listingId));
    // RLS hides another workspace's listing: it's simply not there.
    if (!listing) throw new PermanentError(`no live-id listing ${listingId} in this workspace`);
    return listing;
  };

  return {
    async beginLiveIds(connectionId: string, streamName: string): Promise<string> {
      const stream = restated(streamName);
      try {
        return await inWorkspace(async (tx) => {
          // The stream's earlier listings (held, released or left by a dead worker) are replaced.
          await tx
            .delete(rawLiveIdListings)
            .where(
              and(
                eq(rawLiveIdListings.connectionId, connectionId),
                eq(rawLiveIdListings.stream, stream.name),
              ),
            );
          const [row] = await tx
            .insert(rawLiveIdListings)
            .values({ workspaceId: opts.workspaceId, connectionId, stream: stream.name })
            .returning({ id: rawLiveIdListings.id });
          if (!row) throw new Error("the listing wasn't created");
          return row.id;
        });
      } catch (e) {
        if (postgresError(e)?.code === MISSING_CONNECTION) {
          throw new PermanentError(
            `${stream.name}: connection ${connectionId} is not in this workspace`,
            { cause: e },
          );
        }
        throw e;
      }
    },

    async stageLiveIds(listingId: string, ids: readonly string[]): Promise<void> {
      for (const id of ids) {
        if (typeof id !== "string" || id.length === 0 || Buffer.byteLength(id) > MAX_ID_BYTES) {
          throw new ContractViolationError(
            `a live id must be a non-empty string of at most ${MAX_ID_BYTES} bytes`,
          );
        }
      }
      if (ids.length === 0) return;
      try {
        await inWorkspace(async (tx) => {
          for (let i = 0; i < ids.length; i += STAGE_BATCH) {
            await tx
              .insert(rawLiveIds)
              .values(
                ids
                  .slice(i, i + STAGE_BATCH)
                  .map((id) => ({ workspaceId: opts.workspaceId, listingId, id })),
              )
              .onConflictDoNothing();
          }
        });
      } catch (e) {
        if (postgresError(e)?.code === MISSING_CONNECTION) {
          throw new PermanentError(`no live-id listing ${listingId} in this workspace`, {
            cause: e,
          });
        }
        throw e;
      }
    },

    async reconcileLiveIds(
      listingId: string,
      reconcile: { holdLifted?: boolean } = {},
    ): Promise<LiveIdsOutcome> {
      return inWorkspace(async (tx) => {
        const listing = await listingOf(tx, listingId);
        const stream = restated(listing.stream);
        const holdLifted = reconcile.holdLifted === true;
        if (holdLifted && (listing.heldReason === null || listing.releasedAt === null)) {
          throw new PermanentError(`live-id listing ${listingId} is not a released hold`);
        }
        const { connectionId, startedAt } = listing;
        const wh = groupTableFor(opts.provider, stream.name);
        const qualified = wh && qualifiedName(wh.table);
        // The order loads take them in: raw's lock for the stream, then wh's for the table.
        await tx.execute(
          sql`select pg_advisory_xact_lock(hashtextextended(${`raw:${connectionId}:${stream.name}`}, 0))`,
        );
        if (qualified) {
          await tx.execute(
            sql`select pg_advisory_xact_lock(hashtextextended(${`wh:${connectionId}:${qualified}`}, 0))`,
          );
        }

        // Every group the stream holds: raw's, and wh's (a kept-whole group past raw's limit).
        const whHeld = wh
          ? sql`union select ${sql.identifier(wh.group.name)}::text as g from ${wh.table} where ${sql.identifier(wh.table.connectionId.name)} = ${connectionId}`
          : sql``;
        const held = sql`select group_key as g from raw.records
          where workspace_id = ${opts.workspaceId} and connection_id = ${connectionId}
            and stream = ${stream.name} and group_key is not null
          ${whHeld}`;
        // Held, not listed, and not landed since the listing started.
        const missing = sql`select h.g from (${held}) h
          where not exists (select 1 from raw.live_ids l where l.listing_id = ${listingId} and l.id = h.g)
            and not exists (
              select 1 from raw.records r
              where r.workspace_id = ${opts.workspaceId} and r.connection_id = ${connectionId}
                and r.stream = ${stream.name} and r.group_key = h.g
                and r.landed_at >= ${startedAt.toISOString()}::timestamptz)`;
        const counted = await tx.execute<{ held: string; missing: string; listed: string }>(
          sql`select
            (select count(*) from (${held}) h) as held,
            (select count(*) from (${missing}) m) as missing,
            (select count(*) from raw.live_ids where listing_id = ${listingId}) as listed`,
        );
        const row = counted.rows[0];
        const heldGroups = Number(row?.held ?? 0);
        const missingCount = Number(row?.missing ?? 0);
        const listed = Number(row?.listed ?? 0);

        if (!holdLifted) {
          const decision = checkLiveIds({ held: heldGroups, missing: missingCount, listed });
          if (!decision.safe) {
            await tx
              .update(rawLiveIdListings)
              .set({ heldReason: decision.reason })
              .where(eq(rawLiveIdListings.id, listingId));
            return { held: decision.reason, listed, heldGroups, missing: missingCount };
          }
        }

        const gone =
          missingCount === 0 ? [] : (await tx.execute<{ g: string }>(missing)).rows.map((r) => r.g);
        // On every date, past any retention floor: deleting can't bring back a dropped month.
        for (let i = 0; i < gone.length; i += DELETE_BATCH) {
          const batch = gone.slice(i, i + DELETE_BATCH);
          await tx
            .delete(rawRecords)
            .where(
              and(
                eq(rawRecords.connectionId, connectionId),
                eq(rawRecords.stream, stream.name),
                inArray(rawRecords.groupKey, batch),
              ),
            );
          if (wh) {
            await tx
              .delete(wh.table)
              .where(and(eq(wh.table.connectionId, connectionId), inArray(wh.group, batch)));
          }
        }
        // A released listing's row stays as the record of its release; its ids go.
        if (holdLifted) await tx.delete(rawLiveIds).where(eq(rawLiveIds.listingId, listingId));
        else await tx.delete(rawLiveIdListings).where(eq(rawLiveIdListings.id, listingId));
        return { held: false, listed, heldGroups, deleted: gone.length };
      });
    },

    async abandonLiveIds(listingId: string): Promise<void> {
      // Its staged ids cascade with it.
      await inWorkspace((tx) =>
        tx.delete(rawLiveIdListings).where(eq(rawLiveIdListings.id, listingId)),
      );
    },
  };
}

function qualifiedName(table: Parameters<typeof getTableConfig>[0]): string {
  const { schema, name } = getTableConfig(table);
  return `${schema ?? "public"}.${name}`;
}
