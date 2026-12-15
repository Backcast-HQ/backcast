// The Overview's reads against a real database: the right numbers for a brand in the workspace,
// and nothing at all for another workspace's brand.
import { randomUUID } from "node:crypto";
import {
  adCampaignDaily,
  brands,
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
const brand = randomUUID();
const brandB = randomUUID();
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
      [A, brand, "100.50"],
      [B, brandB, "999.00"],
    ] as const) {
      const connection = randomUUID();
      await conn.tenant.withWorkspace(ws, async (tx) => {
        await tx.insert(workspaces).values({ id: ws, name: ws, slug: ws });
        await tx.insert(brands).values({
          workspaceId: ws,
          id,
          name: "brand",
          reportingTimeZone: "UTC",
          reportingCurrency: "USD",
        });
        await tx.insert(connections).values({
          workspaceId: ws,
          id: connection,
          brandId: id,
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

  it("reads the brand's last month against the month before", async () => {
    const data = await conn.tenant.withWorkspace(A, (tx) =>
      loadOverview(tx, brand, parseView({ metric: "spend" }), now),
    );
    expect(data?.days).toEqual({ from: "2026-03-01", to: "2026-03-31" });
    // Each tile reads one source (ADR 0042): the brand's Google Ads, and Shopify's and GA4's,
    // which it hasn't connected, so those have none.
    expect(data?.tiles).toContain("spend@google-ads");
    expect(data?.totals.rows[0]?.values["spend@google-ads"]).toBe("100.5");
    expect(data?.totals.compare_rows?.[0]?.values["spend@google-ads"]).toBe("50.25");
    expect(data?.unbound.has("spend@google-ads")).toBe(false);
    expect(data?.unbound.has("revenue@shopify")).toBe(true);
    expect(data?.charted).toBe("spend@google-ads");
    expect(data?.granularity).toBe("day");
    expect(data?.series?.rows).toHaveLength(31);
    expect(data?.series?.compare_rows).toHaveLength(31);
  });

  it("charts the chosen tile, or the first with a source", async () => {
    const data = await conn.tenant.withWorkspace(A, (tx) =>
      loadOverview(tx, brand, parseView({ metric: "ctr", compare: "none" }), now),
    );
    expect(data?.charted).toBe("ctr@google-ads");
    // Revenue from Shopify, which the brand hasn't connected: the first tile with a source.
    const none = await conn.tenant.withWorkspace(A, (tx) =>
      loadOverview(tx, brand, parseView({ metric: "revenue", compare: "none" }), now),
    );
    expect(none?.charted).toBe("spend@google-ads");
    expect(data?.totals.compare_rows).toBeUndefined();
  });

  it("finds nothing for another workspace's brand", async () => {
    const data = await conn.tenant.withWorkspace(A, (tx) =>
      loadOverview(tx, brandB, parseView({}), now),
    );
    expect(data).toBeNull();
  });
});
