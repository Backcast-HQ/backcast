// The connection.purge job: deletes a removed connection's data and then the connection, in the
// job's own workspace only, never a connection still in use; stops between batches when its signal
// aborts and finishes on the next try; and the sweep sends the job again for removals still there.
import { randomUUID } from "node:crypto";
import {
  adCampaigns,
  brands,
  connect,
  connections,
  effortLinks,
  efforts,
  rawRecords,
  removeConnection,
  syncState,
  workspaces,
  type Connection,
  type ScopedTx,
} from "@backcast/db";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import { settleRemovedEfforts } from "@backcast/goals";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { purgeConnection, sweepConnectionPurges } from "../src/connection-purge.ts";

const quiet = { info: () => {}, warn: () => {}, error: () => {} };

describe("sweepConnectionPurges", () => {
  it("sends each removal still there again, and logs the ones over a day old", async () => {
    const now = new Date("2026-12-09T12:00:00Z");
    const pending = [
      { workspaceId: randomUUID(), connectionId: randomUUID(), removedAt: new Date(0) },
      {
        workspaceId: randomUUID(),
        connectionId: randomUUID(),
        removedAt: new Date("2026-12-09T11:00:00Z"),
      },
    ];
    const asked: Date[] = [];
    const sent: unknown[] = [];
    const errors: unknown[] = [];
    const n = await sweepConnectionPurges({
      system: {
        pendingConnectionPurges: async (before) => {
          asked.push(before);
          return pending;
        },
      },
      send: async (ids) => sent.push(ids),
      log: { ...quiet, error: (_msg, fields) => errors.push(fields) },
      now: () => now,
    });
    expect(n).toBe(2);
    // Not one removed in the last ten minutes: its first job may still be queued.
    expect(asked).toEqual([new Date("2026-12-09T11:50:00Z")]);
    expect(sent).toEqual(
      pending.map((p) => ({ workspaceId: p.workspaceId, connectionId: p.connectionId })),
    );
    expect(errors).toEqual([{ connections: [pending[0]?.connectionId] }]);
  });
});

describe.runIf(adminUrl)("purgeConnection", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let conn: Connection;
  const A = randomUUID();
  const B = randomUUID();
  const ids = { brandA: randomUUID(), brandB: randomUUID(), live: randomUUID() };
  const inWs = <T>(ws: string, fn: (tx: ScopedTx) => Promise<T>) =>
    conn.tenant.withWorkspace(ws, fn);

  /** A connection with a campaign, an effort for it and a few months of rows. */
  const make = async (ws: string, brandId: string, id = randomUUID()) => {
    await inWs(ws, async (tx) => {
      await tx.insert(connections).values({
        workspaceId: ws,
        id,
        brandId,
        provider: "meta-ads",
        externalAccountId: `act_${id.slice(0, 8)}`,
        name: "Ads",
      });
      for (const date of ["2026-10-05", "2026-11-05", "2026-12-05"]) {
        await tx.insert(rawRecords).values({
          workspaceId: ws,
          connectionId: id,
          stream: "campaign_performance_daily",
          date,
          rowKey: '["1"]',
          payload: {},
          runId: randomUUID(),
        });
      }
      await tx
        .insert(adCampaigns)
        .values({ workspaceId: ws, connectionId: id, campaignId: "1", name: "c" });
      await tx.insert(syncState).values({
        workspaceId: ws,
        connectionId: id,
        stream: "campaign_performance_daily",
      });
    });
    return id;
  };

  /** What the app's Remove does, in one transaction. */
  const remove = (ws: string, brandId: string, id: string) =>
    inWs(ws, async (tx) => {
      const removed = await removeConnection(tx, brandId, id, { removeLogins: false });
      if (removed) await settleRemovedEfforts(tx, brandId, removed.efforts);
    });

  const rowsOf = (ws: string, id: string) =>
    inWs(ws, async (tx) => ({
      connection: (await tx.select().from(connections).where(eq(connections.id, id))).length,
      raw: (await tx.select().from(rawRecords).where(eq(rawRecords.connectionId, id))).length,
      campaigns: (await tx.select().from(adCampaigns).where(eq(adCampaigns.connectionId, id)))
        .length,
    }));

  beforeAll(async () => {
    db = await migratedDatabase("backcast_worker_connection_purge");
    conn = connect(db.appUrl, { max: 2 });
    for (const [ws, brandId] of [
      [A, ids.brandA],
      [B, ids.brandB],
    ] as const) {
      await inWs(ws, async (tx) => {
        await tx.insert(workspaces).values({ id: ws, name: "w", slug: `wp-${ws.slice(0, 8)}` });
        await tx.insert(brands).values({
          workspaceId: ws,
          id: brandId,
          name: "brand",
          reportingTimeZone: "UTC",
          reportingCurrency: "USD",
        });
        await tx.execute(
          sql`select ensure_month_partitions('raw.records'::regclass, '2026-10-01'::date, '2026-12-01'::date)`,
        );
      });
    }
    await make(A, ids.brandA, ids.live);
  });

  afterAll(async () => {
    await conn?.close();
    await db?.drop();
  });

  it("deletes a removed connection's data, then the connection", async () => {
    const id = await make(A, ids.brandA);
    await remove(A, ids.brandA, id);
    expect(await rowsOf(A, id)).toEqual({ connection: 1, raw: 3, campaigns: 1 });
    expect(
      await purgeConnection({ db: conn, log: quiet }, { workspaceId: A, connectionId: id }),
    ).toEqual({ outcome: "purged", rows: 4, efforts: 0 });
    expect(await rowsOf(A, id)).toEqual({ connection: 0, raw: 0, campaigns: 0 });
    // Again, there's nothing to do.
    expect(
      await purgeConnection({ db: conn, log: quiet }, { workspaceId: A, connectionId: id }),
    ).toEqual({ outcome: "missing" });
    expect(await rowsOf(A, ids.live)).toEqual({ connection: 1, raw: 3, campaigns: 1 });
  });

  it("never purges a connection still in use, whatever the job says", async () => {
    expect(
      await purgeConnection({ db: conn, log: quiet }, { workspaceId: A, connectionId: ids.live }),
    ).toEqual({ outcome: "missing" });
    expect(await rowsOf(A, ids.live)).toEqual({ connection: 1, raw: 3, campaigns: 1 });
  });

  it("works only in the job's workspace", async () => {
    const id = await make(B, ids.brandB);
    await remove(B, ids.brandB, id);
    expect(
      await purgeConnection({ db: conn, log: quiet }, { workspaceId: A, connectionId: id }),
    ).toEqual({ outcome: "missing" });
    expect(await rowsOf(B, id)).toEqual({ connection: 1, raw: 3, campaigns: 1 });
    expect(
      await purgeConnection({ db: conn, log: quiet }, { workspaceId: B, connectionId: id }),
    ).toMatchObject({ outcome: "purged" });
  });

  it("stops between batches when its job is cut off, and finishes on the next try", async () => {
    const id = await make(A, ids.brandA);
    await remove(A, ids.brandA, id);
    const stop = new AbortController();
    let batches = 0;
    // A db whose second transaction aborts the job, as an expiry would mid-purge.
    const counting: Connection = {
      ...conn,
      tenant: new Proxy(conn.tenant, {
        get(target, prop, receiver) {
          if (prop !== "withWorkspace") return Reflect.get(target, prop, receiver) as unknown;
          return async (ws: string, fn: (tx: ScopedTx) => Promise<unknown>) => {
            batches += 1;
            const out = await target.withWorkspace(ws, fn);
            if (batches === 3) stop.abort();
            return out;
          };
        },
      }),
    };
    await expect(
      purgeConnection(
        { db: counting, log: quiet },
        { workspaceId: A, connectionId: id },
        stop.signal,
      ),
    ).rejects.toThrow();
    const partway = await rowsOf(A, id);
    expect(partway.connection).toBe(1);
    expect(partway.raw).toBe(2);
    expect(
      await purgeConnection({ db: conn, log: quiet }, { workspaceId: A, connectionId: id }),
    ).toMatchObject({ outcome: "purged", rows: 3 });
    expect(await rowsOf(A, id)).toEqual({ connection: 0, raw: 0, campaigns: 0 });
  });

  it("settles an effort a discovery linked after the removal", async () => {
    const id = await make(A, ids.brandA);
    await remove(A, ids.brandA, id);
    const late = randomUUID();
    await inWs(A, async (tx) => {
      await tx.insert(efforts).values({
        workspaceId: A,
        id: late,
        brandId: ids.brandA,
        name: "Campaign",
        channel: "paid_social",
        origin: "discovered",
      });
      await tx.insert(effortLinks).values({
        workspaceId: A,
        brandId: ids.brandA,
        connectionId: id,
        objectType: "ad_campaign",
        externalId: "1",
        effortId: late,
      });
    });
    expect(
      await purgeConnection({ db: conn, log: quiet }, { workspaceId: A, connectionId: id }),
    ).toMatchObject({ outcome: "purged", efforts: 1 });
    expect(await inWs(A, (tx) => tx.select().from(efforts).where(eq(efforts.id, late)))).toEqual(
      [],
    );
  });
});
