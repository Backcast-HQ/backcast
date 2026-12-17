// Held live-id passes (ADR 0041): what the Health page shows, an owner or admin's release, and the
// worker's check at the start of a sync. Run inside withMember or withWorkspace: RLS keeps every
// statement to one workspace. Nothing here deletes records; the worker's reconcile does.
import { and, eq, isNotNull, isNull } from "drizzle-orm";
import type { ScopedTx } from "./tenant.ts";
import { syncState } from "./schema/connections.ts";
import { rawLiveIdListings } from "./schema/raw.ts";

/** A held pass can be released, and its release run, this long after its listing started. */
const HOLD_DAYS = 7;

export interface HeldLiveIdPass {
  listingId: string;
  connectionId: string;
  stream: string;
  startedAt: Date;
  reason: string;
  releasedAt: Date | null;
  /** Past its week: nothing to release, the next weekly listing is used. */
  stale: boolean;
}

const sinceHoldDays = (now: Date) => new Date(now.getTime() - HOLD_DAYS * 86_400_000);

/**
 * Each stream's held pass still waiting on a person: its sync state says held, and its listing is
 * held. A pass released and run, or replaced by a pass that wasn't held, isn't listed.
 */
export async function heldLiveIdPasses(tx: ScopedTx, now: Date): Promise<HeldLiveIdPass[]> {
  const rows = await tx
    .select({
      listingId: rawLiveIdListings.id,
      connectionId: rawLiveIdListings.connectionId,
      stream: rawLiveIdListings.stream,
      startedAt: rawLiveIdListings.startedAt,
      reason: rawLiveIdListings.heldReason,
      releasedAt: rawLiveIdListings.releasedAt,
    })
    .from(rawLiveIdListings)
    .innerJoin(
      syncState,
      and(
        eq(syncState.workspaceId, rawLiveIdListings.workspaceId),
        eq(syncState.connectionId, rawLiveIdListings.connectionId),
        eq(syncState.stream, rawLiveIdListings.stream),
      ),
    )
    .where(and(isNotNull(rawLiveIdListings.heldReason), isNotNull(syncState.liveIdsHeld)));
  const since = sinceHoldDays(now);
  return rows.map((r) => ({ ...r, reason: r.reason ?? "", stale: r.startedAt <= since }));
}

export type ReleaseOutcome = "released" | "stale" | "missing";

/**
 * Records a person's release of a held pass on a connection, and nothing else: the connection's
 * next sync runs it. Refused when the listing isn't this connection's, isn't held, was released
 * already or started over 7 days ago.
 */
export async function releaseLiveIdHold(
  tx: ScopedTx,
  opts: { connectionId: string; listingId: string; userId: string; now: Date },
): Promise<{ outcome: ReleaseOutcome; stream?: string }> {
  const [listing] = await tx
    .select()
    .from(rawLiveIdListings)
    .where(
      and(
        eq(rawLiveIdListings.id, opts.listingId),
        eq(rawLiveIdListings.connectionId, opts.connectionId),
        isNotNull(rawLiveIdListings.heldReason),
        isNull(rawLiveIdListings.releasedAt),
      ),
    )
    .for("update");
  if (!listing) return { outcome: "missing" };
  if (listing.startedAt <= sinceHoldDays(opts.now)) return { outcome: "stale" };
  await tx
    .update(rawLiveIdListings)
    .set({ releasedBy: opts.userId, releasedAt: opts.now })
    .where(eq(rawLiveIdListings.id, listing.id));
  return { outcome: "released", stream: listing.stream };
}

/** Clears a stream's held reason once its released pass has run. */
export async function clearLiveIdsHeld(
  tx: ScopedTx,
  connectionId: string,
  stream: string,
): Promise<void> {
  await tx
    .update(syncState)
    .set({ liveIdsHeld: null })
    .where(and(eq(syncState.connectionId, connectionId), eq(syncState.stream, stream)));
}

export interface ReleasedLiveIdPass {
  listingId: string;
  stream: string;
  releasedBy: string | null;
  /** Past its week by now: the worker logs it and leaves it. */
  stale: boolean;
}

/**
 * A connection's released passes not yet run, for the worker at the start of a sync: held,
 * released, and the stream's sync state still held (the run clears it).
 */
export async function releasedLiveIdPasses(
  tx: ScopedTx,
  connectionId: string,
  now: Date,
): Promise<ReleasedLiveIdPass[]> {
  const rows = await tx
    .select({
      listingId: rawLiveIdListings.id,
      stream: rawLiveIdListings.stream,
      releasedBy: rawLiveIdListings.releasedBy,
      startedAt: rawLiveIdListings.startedAt,
    })
    .from(rawLiveIdListings)
    .innerJoin(
      syncState,
      and(
        eq(syncState.workspaceId, rawLiveIdListings.workspaceId),
        eq(syncState.connectionId, rawLiveIdListings.connectionId),
        eq(syncState.stream, rawLiveIdListings.stream),
      ),
    )
    .where(
      and(
        eq(rawLiveIdListings.connectionId, connectionId),
        isNotNull(rawLiveIdListings.heldReason),
        isNotNull(rawLiveIdListings.releasedAt),
        isNotNull(syncState.liveIdsHeld),
      ),
    );
  const since = sinceHoldDays(now);
  return rows.map(({ startedAt, ...r }) => ({ ...r, stale: startedAt <= since }));
}
