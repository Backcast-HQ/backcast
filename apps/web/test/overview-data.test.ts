// The Overview's reads against a real database: the right numbers for a client in the workspace,
// and nothing at all for another workspace's client.
import { randomUUID } from "node:crypto";
import {
  adCampaignDaily,
  clients,
  connect,
  connections,
  workspaces,
  type Connection,
} from "@backcast/db";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadOverview } from "../lib/overview-data.ts";
import { parseView } from "../lib/overview.ts";

const A = randomUUID();
const B = randomUUID();
const client = randomUUID();
const clientB = randomUUID();
const now = new Date("2026-04-10T12:00:00Z"); // last month: March 2026

describe.runIf(adminUrl)("loadOverview", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let conn: Connection;

  const spendDay = (workspaceId: string, connectionId: string, date: string, spend: string) => ({
    workspaceId,
    connectionId,
    date,
    campaignId: "c1",
    sourceTz: "UTC",
    currency: "USD",
    impressions: 1000,
    clicks: 10,
    spend,
    runId: randomUUID(),
  });

  beforeAll(async () => {
    db = await migratedDatabase("backcast_web_overview");
    conn = connect(db.appUrl, { max: 2 });
    const admin = new pg.Client({ connectionString: db.url });
    await admin.connect();
    await admin.query(
      "select ensure_month_partitions('wh.ad_campaign_daily'::regclass, '2026-02-01', '2026-03-31')",
    );
    await admin.end();
    for (const [ws, id, spend] of [
      [A, client, "100.50"],
      [B, clientB, "999.00"],
    ] as const) {
      const connection = randomUUID();
      await conn.tenant.withWorkspace(ws, async (tx) => {
        await tx.insert(workspaces).values({ id: ws, name: ws, slug: ws });
        await tx.insert(clients).values({
          workspaceId: ws,
          id,
          name: "client",
          reportingTimeZone: "UTC",
          reportingCurrency: "USD",
        });
        await tx.insert(connections).values({
          workspaceId: ws,
          id: connection,
          clientId: id,
          provider: "google-ads",
          externalAccountId: "1",
          name: "Google",
        });
        await tx
          .insert(adCampaignDaily)
          .values([
            spendDay(ws, connection, "2026-03-10", spend),
            spendDay(ws, connection, "2026-02-10", "50.25"),
          ]);
      });
    }
  }, 120_000);

  afterAll(async () => {
    await conn?.close();
    await db?.drop();
  });

  it("reads the client's last month against the month before", async () => {
    const data = await conn.tenant.withWorkspace(A, (tx) =>
      loadOverview(tx, client, parseView({ metric: "spend" }), now),
    );
    expect(data?.days).toEqual({ from: "2026-03-01", to: "2026-03-31" });
    expect(data?.totals.rows[0]?.values.spend).toBe("100.5");
    expect(data?.totals.compare_rows?.[0]?.values.spend).toBe("50.25");
    // Every tile has a source now that whole-store revenue (net sales) is bound.
    expect([...(data?.unbound ?? [])]).toEqual([]);
    expect(data?.charted).toBe("spend");
    expect(data?.granularity).toBe("day");
    expect(data?.series?.rows).toHaveLength(31);
    expect(data?.series?.compare_rows).toHaveLength(31);
  });

  it("charts the chosen tile, revenue included", async () => {
    const data = await conn.tenant.withWorkspace(A, (tx) =>
      loadOverview(tx, client, parseView({ metric: "revenue", compare: "none" }), now),
    );
    expect(data?.charted).toBe("revenue");
    expect(data?.totals.compare_rows).toBeUndefined();
  });

  it("finds nothing for another workspace's client", async () => {
    const data = await conn.tenant.withWorkspace(A, (tx) =>
      loadOverview(tx, clientB, parseView({}), now),
    );
    expect(data).toBeNull();
  });
});
