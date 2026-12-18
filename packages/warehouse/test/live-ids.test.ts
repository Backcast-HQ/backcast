// Live-id passes on a real database (ADR 0041): a listing staged a batch at a time, compared with
// the groups raw and wh hold, deleting the missing ones together or holding the pass, and never
// reaching another workspace.
import { randomUUID } from "node:crypto";
import { ContractViolationError, PermanentError } from "@backcast/connectors-sdk";
import {
  brands,
  connect,
  connections,
  crmDeals,
  rawLiveIdListings,
  rawLiveIds,
  rawRecords,
  workspaces,
  type Connection,
} from "@backcast/db";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import { and, asc, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mappings, rawDestination } from "../src/index.ts";

const deal = (dealId: string) => ({
  date: "2026-03-01",
  dealId,
  happenedAt: "2026-03-01T14:00:00.000Z",
  createdAt: "2026-03-01T14:00:00.000Z",
  deleted: false,
  closedAt: null,
  pipelineId: "default",
  pipelineLabel: "Sales Pipeline",
  stageId: "appointmentscheduled",
  stageLabel: "Appointment scheduled",
  isClosed: false,
  isWon: false,
  amount: "100",
  currency: "USD",
  originalSource: "DIRECT_TRAFFIC",
});
const ids = (n: number, from = 1) => Array.from({ length: n }, (_, i) => String(from + i));

describe.runIf(adminUrl)("live-id passes", () => {
  const A = randomUUID();
  const B = randomUUID();
  const connA = randomUUID();
  const connB = randomUUID();
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let c: Connection;

  const streams = [{ name: "deals", key: ["dealId"], restateBy: "dealId" }];
  const dest = (ws: string) =>
    rawDestination({ db: c, workspaceId: ws, runId: randomUUID(), streams, provider: "hubspot" });

  const land = async (ws: string, conn: string, dealIds: string[]) => {
    await dest(ws).replaceGroups(conn, "deals", "dealId", dealIds, dealIds.map(deal) as never);
    const load = mappings.groupLoaderFor("hubspot", "deals");
    if (!load) throw new Error("deals");
    await load({
      db: c,
      workspaceId: ws,
      connectionId: conn,
      stream: "deals",
      groups: dealIds,
      runId: randomUUID(),
      sourceTz: "UTC",
      reportTz: "UTC",
    });
  };
  const clear = (ws: string, conn: string) =>
    c.tenant.withWorkspace(ws, async (tx) => {
      await tx.delete(rawRecords).where(eq(rawRecords.connectionId, conn));
      await tx.delete(crmDeals).where(eq(crmDeals.connectionId, conn));
      await tx.delete(rawLiveIdListings).where(eq(rawLiveIdListings.connectionId, conn));
    });
  const rawIds = (ws: string, conn: string) =>
    c.tenant.withWorkspace(ws, async (tx) =>
      (
        await tx
          .select({ g: rawRecords.groupKey })
          .from(rawRecords)
          .where(eq(rawRecords.connectionId, conn))
          .orderBy(asc(rawRecords.groupKey))
      ).map((r) => r.g),
    );
  const whIds = (ws: string, conn: string) =>
    c.tenant.withWorkspace(ws, async (tx) =>
      (
        await tx
          .select({ g: crmDeals.dealId })
          .from(crmDeals)
          .where(eq(crmDeals.connectionId, conn))
          .orderBy(asc(crmDeals.dealId))
      ).map((r) => r.g),
    );
  const listings = (ws: string) =>
    c.tenant.withWorkspace(ws, (tx) => tx.select().from(rawLiveIdListings));
  const staged = (ws: string, listingId: string) =>
    c.tenant.withWorkspace(ws, (tx) =>
      tx.select().from(rawLiveIds).where(eq(rawLiveIds.listingId, listingId)),
    );
  const list = async (ws: string, conn: string, listed: string[]) => {
    const d = dest(ws);
    const id = await d.beginLiveIds(conn, "deals");
    await d.stageLiveIds(id, listed);
    return id;
  };
  const sorted = (xs: string[]) => [...xs].sort();

  beforeAll(async () => {
    db = await migratedDatabase("backcast_wh_live_ids");
    c = connect(db.appUrl, { max: 4 });
    for (const [ws, slug, conn] of [
      [A, "alpha", connA],
      [B, "bravo", connB],
    ] as const) {
      const brand = randomUUID();
      await c.tenant.withWorkspace(ws, async (tx) => {
        await tx.insert(workspaces).values({ id: ws, name: slug, slug });
        await tx.insert(brands).values({
          workspaceId: ws,
          id: brand,
          name: slug,
          reportingTimeZone: "UTC",
          reportingCurrency: "USD",
        });
        await tx.insert(connections).values({
          workspaceId: ws,
          id: conn,
          brandId: brand,
          provider: "hubspot",
          externalAccountId: `${slug}-1`,
          name: slug,
        });
      });
    }
  });

  afterAll(async () => {
    await c?.close();
    await db?.drop();
  });

  it("deletes the groups the listing left out from raw and wh together", async () => {
    await clear(A, connA);
    await land(A, connA, ids(20));
    const listingId = await list(A, connA, [...ids(18), "999"]);
    // Pagination repeats an id: staged once.
    await dest(A).stageLiveIds(listingId, ["1", "2"]);
    const outcome = await dest(A).reconcileLiveIds(listingId);
    expect(outcome).toEqual({ held: false, listed: 19, heldGroups: 20, deleted: 2 });
    expect(await rawIds(A, connA)).toEqual(sorted(ids(18)));
    expect(await whIds(A, connA)).toEqual(sorted(ids(18)));
    // A pass that deleted leaves no listing behind.
    expect(await listings(A)).toEqual([]);
  });

  it("keeps a group landed after the listing started", async () => {
    await clear(A, connA);
    await land(A, connA, ids(20));
    const d = dest(A);
    const listingId = await d.beginLiveIds(connA, "deals");
    // A new deal lands while the listing pages past it, and a held one changes.
    await land(A, connA, ["21", "20"]);
    await d.stageLiveIds(listingId, ids(19));
    const outcome = await d.reconcileLiveIds(listingId);
    expect(outcome).toMatchObject({ held: false, heldGroups: 21, deleted: 0 });
    expect(await rawIds(A, connA)).toEqual(sorted(ids(21)));
  });

  it("deletes a deal wh holds after raw's copy is gone", async () => {
    await clear(A, connA);
    await land(A, connA, ids(20));
    // Raw past its limit: deal 20 is in wh only.
    await c.tenant.withWorkspace(A, (tx) =>
      tx
        .delete(rawRecords)
        .where(and(eq(rawRecords.connectionId, connA), eq(rawRecords.groupKey, "20"))),
    );
    const listingId = await list(A, connA, ids(19));
    expect(await dest(A).reconcileLiveIds(listingId)).toMatchObject({
      held: false,
      heldGroups: 20,
      deleted: 1,
    });
    expect(await whIds(A, connA)).toEqual(sorted(ids(19)));
  });

  it("holds a pass that would delete too much, keeping its ids until released", async () => {
    await clear(A, connA);
    await land(A, connA, ids(20));
    const d = dest(A);
    const empty = await d.beginLiveIds(connA, "deals");
    expect(await d.reconcileLiveIds(empty)).toMatchObject({
      held: expect.stringContaining("found no records on the platform"),
      listed: 0,
      heldGroups: 20,
      missing: 20,
    });

    // Replaced by the next listing, which deletes 11 of 20: over both limits.
    const listingId = await list(A, connA, ids(9));
    expect((await listings(A)).map((l) => l.id)).toEqual([listingId]);
    const outcome = await d.reconcileLiveIds(listingId);
    expect(outcome).toMatchObject({ held: expect.stringContaining("11 of 20"), missing: 11 });
    expect(await rawIds(A, connA)).toHaveLength(20);
    expect(await whIds(A, connA)).toHaveLength(20);
    const [held] = await listings(A);
    expect(held?.heldReason).toContain("11 of 20");
    expect(await staged(A, listingId)).toHaveLength(9);

    // Only a released hold can be lifted.
    await expect(d.reconcileLiveIds(listingId, { holdLifted: true })).rejects.toThrow(
      PermanentError,
    );
    await c.tenant.withWorkspace(A, (tx) =>
      tx
        .update(rawLiveIdListings)
        .set({ releasedAt: new Date() })
        .where(eq(rawLiveIdListings.id, listingId)),
    );
    // A deal changed since the listing started is live, so it stays.
    await land(A, connA, ["15"]);
    expect(await d.reconcileLiveIds(listingId, { holdLifted: true })).toEqual({
      held: false,
      listed: 9,
      heldGroups: 20,
      deleted: 10,
    });
    expect(await rawIds(A, connA)).toEqual(sorted([...ids(9), "15"]));
    expect(await whIds(A, connA)).toEqual(sorted([...ids(9), "15"]));
    // The released listing stays as the record of its release; its ids go.
    expect((await listings(A))[0]?.releasedAt).not.toBeNull();
    expect(await staged(A, listingId)).toEqual([]);
  });

  it("abandons a listing without deleting anything else", async () => {
    await clear(A, connA);
    await land(A, connA, ids(5));
    const listingId = await list(A, connA, ids(2));
    await dest(A).abandonLiveIds(listingId);
    expect(await listings(A)).toEqual([]);
    expect(await staged(A, listingId)).toEqual([]);
    expect(await rawIds(A, connA)).toHaveLength(5);
  });

  it("refuses bad ids and streams that don't restate by group", async () => {
    const d = dest(A);
    const listingId = await d.beginLiveIds(connA, "deals");
    await expect(d.stageLiveIds(listingId, [""])).rejects.toThrow(ContractViolationError);
    await expect(d.stageLiveIds(listingId, ["x".repeat(1001)])).rejects.toThrow(
      ContractViolationError,
    );
    await expect(
      rawDestination({
        db: c,
        workspaceId: A,
        runId: randomUUID(),
        streams: [{ name: "contact_daily", key: ["lifecycleStage"] }],
        provider: "hubspot",
      }).beginLiveIds(connA, "contact_daily"),
    ).rejects.toThrow(ContractViolationError);
    // Without the provider, the wh table is unknown: it refuses rather than compare raw alone.
    await expect(
      rawDestination({ db: c, workspaceId: A, runId: randomUUID(), streams }).beginLiveIds(
        connA,
        "deals",
      ),
    ).rejects.toThrow(PermanentError);
    await d.abandonLiveIds(listingId);
  });

  describe("tenant isolation", () => {
    it("keeps a listing staged in one workspace invisible in another", async () => {
      await clear(A, connA);
      const listingId = await list(A, connA, ids(3));
      expect(await listings(B)).toEqual([]);
      expect(await staged(B, listingId)).toEqual([]);
      await expect(dest(B).reconcileLiveIds(listingId)).rejects.toThrow(PermanentError);
      await expect(dest(B).stageLiveIds(listingId, ["4"])).rejects.toThrow(PermanentError);
      // Abandoning another workspace's listing is a no-op.
      await dest(B).abandonLiveIds(listingId);
      expect(await staged(A, listingId)).toHaveLength(3);
      await dest(A).abandonLiveIds(listingId);
    });

    it("deletes nothing when one workspace names another's connection", async () => {
      await clear(B, connB);
      await land(B, connB, ids(5));
      await expect(dest(A).beginLiveIds(connB, "deals")).rejects.toThrow(PermanentError);
      expect(await rawIds(B, connB)).toHaveLength(5);
    });

    it("leaves another workspace's rows alone when a pass deletes the same ids", async () => {
      await clear(A, connA);
      await clear(B, connB);
      await land(A, connA, ids(20));
      await land(B, connB, ids(20));
      const listingId = await list(A, connA, ids(18));
      expect(await dest(A).reconcileLiveIds(listingId)).toMatchObject({ deleted: 2 });
      expect(await rawIds(A, connA)).toHaveLength(18);
      expect(await rawIds(B, connB)).toEqual(sorted(ids(20)));
      expect(await whIds(B, connB)).toEqual(sorted(ids(20)));
    });
  });
});
