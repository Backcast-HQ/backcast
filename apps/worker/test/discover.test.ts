// After a sync, a connection in reports turns its campaigns into efforts; one left out makes none,
// and a connection id from another workspace finds nothing.
import { randomUUID } from "node:crypto";
import {
  adCampaignDaily,
  adCampaigns,
  brands,
  connect,
  connections,
  efforts,
  workspaces,
  type Connection,
} from "@backcast/db";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { discoverAfterSync } from "../src/discover.ts";

const A = randomUUID();
const B = randomUUID();
const brand = randomUUID();
const shown = randomUUID();
const hidden = randomUUID();

describe.runIf(adminUrl)("discoverAfterSync", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let c: Connection;

  beforeAll(async () => {
    db = await migratedDatabase("backcast_worker_discover");
    c = connect(db.appUrl, { max: 2 });
    await c.tenant.withWorkspace(A, async (tx) => {
      await tx.insert(workspaces).values({ id: A, name: "a", slug: "wd-a" });
      await tx.insert(brands).values({
        workspaceId: A,
        id: brand,
        name: "Store",
        reportingTimeZone: "UTC",
        reportingCurrency: "USD",
      });
      for (const [id, inReports] of [
        [shown, true],
        [hidden, false],
      ] as const) {
        await tx.insert(connections).values({
          workspaceId: A,
          id,
          brandId: brand,
          provider: "google-ads",
          externalAccountId: id.slice(0, 8),
          name: "Google",
          inReports,
        });
        await tx
          .insert(adCampaigns)
          .values({ workspaceId: A, connectionId: id, campaignId: "c1", name: "Brand" });
      }
      await tx.execute(
        sql`select ensure_month_partitions('wh.ad_campaign_daily'::regclass, '2026-03-01', '2026-03-31')`,
      );
      for (const id of [shown, hidden]) {
        await tx.insert(adCampaignDaily).values({
          workspaceId: A,
          connectionId: id,
          date: "2026-03-02",
          campaignId: "c1",
          sourceTz: "UTC",
          currency: "USD",
          impressions: 10,
          clicks: 1,
          spend: "1.00",
          runId: randomUUID(),
        });
      }
    });
    await c.tenant.withWorkspace(B, (tx) =>
      tx.insert(workspaces).values({ id: B, name: "b", slug: "wd-b" }),
    );
  }, 120_000);

  afterAll(async () => {
    await c?.close();
    await db?.drop();
  });

  it("discovers a connection in reports, as paid search for Google Ads", async () => {
    expect(
      await discoverAfterSync(
        c,
        { workspaceId: A, connectionId: shown },
        { through: "2026-03-20" },
      ),
    ).toEqual({
      created: 1,
      refreshed: 0,
    });
    const rows = await c.tenant.withWorkspace(A, (tx) =>
      tx.select().from(efforts).where(eq(efforts.brandId, brand)),
    );
    expect(rows.map((r) => [r.name, r.channel])).toEqual([["Brand", "paid_search"]]);
  });

  it("makes no efforts for a connection left out of reports", async () => {
    expect(
      await discoverAfterSync(
        c,
        { workspaceId: A, connectionId: hidden },
        { through: "2026-03-20" },
      ),
    ).toEqual({
      skipped: "connection is not in reports",
    });
  });

  it("makes no efforts for a connection a person removed", async () => {
    const removed = randomUUID();
    await c.tenant.withWorkspace(A, (tx) =>
      tx.insert(connections).values({
        workspaceId: A,
        id: removed,
        brandId: brand,
        provider: "google-ads",
        externalAccountId: removed.slice(0, 8),
        name: "Google",
        enabled: false,
        inReports: false,
        removedAt: new Date(),
      }),
    );
    expect(
      await discoverAfterSync(
        c,
        { workspaceId: A, connectionId: removed },
        { through: "2026-03-20" },
      ),
    ).toEqual({ skipped: "connection was removed" });
  });

  it("finds nothing for another workspace's connection", async () => {
    expect(
      await discoverAfterSync(
        c,
        { workspaceId: B, connectionId: shown },
        { through: "2026-03-20" },
      ),
    ).toEqual({
      skipped: "no such connection in this workspace",
    });
  });
});
