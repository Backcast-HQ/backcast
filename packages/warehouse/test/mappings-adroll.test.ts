// The AdRoll mappings: exact money, click-through and view-through conversions kept apart, names,
// and a load of rows into the same ad tables as the other ad platforms, each workspace's to itself.
import { randomUUID } from "node:crypto";
import {
  adCampaignDaily,
  adCampaigns,
  adConversionActionDaily,
  adConversionActions,
  brands,
  connect,
  connections,
  workspaces,
  type Connection,
} from "@backcast/db";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import { asc, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mappings, rawDestination } from "../src/index.ts";

const ctx = { workspaceId: "ws", connectionId: "conn", runId: "run", sourceTz: "UTC" };
const CAMPAIGN = "DEMOCAMPAIGN0000000001";
const report = (over = {}) => ({
  date: "2026-03-01",
  campaignId: CAMPAIGN,
  campaignName: "Demo Retargeting",
  impressions: 4000,
  clicks: 60,
  spend: "43.17",
  currency: "USD",
  ...over,
});
const action = (actionType: string, conversions: string, conversionsValue: string) => ({
  date: "2026-03-01",
  campaignId: CAMPAIGN,
  actionType,
  conversions,
  conversionsValue,
  currency: "USD",
});

describe("adroll mappings", () => {
  it("loads spend exactly, with no engagement and no campaign conversions", () => {
    const [row] = mappings.adrollCampaignReport.map(
      mappings.adrollCampaignReportDaily.parse(report()),
      ctx,
    );
    expect(row).toEqual({
      workspaceId: "ws",
      connectionId: "conn",
      date: "2026-03-01",
      campaignId: CAMPAIGN,
      sourceTz: "UTC",
      currency: "USD",
      impressions: 4000,
      clicks: 60,
      spend: "43.17",
      conversions: null,
      conversionsValue: null,
      // Engagement counts AdRoll doesn't report are null, never zero (ADR 0023).
      likes: null,
      comments: null,
      shares: null,
      follows: null,
      videoViews: null,
      videoViews2s: null,
      engagements: null,
      linkClicks: null,
      runId: "run",
    });
  });

  it("refuses a float amount", () => {
    expect(() => mappings.adrollCampaignReportDaily.parse(report({ spend: 43.17 }))).toThrow();
  });

  it("counts click-through conversions as purchases, and keeps view-through apart", () => {
    expect(mappings.adrollActionCategory("click_through")).toBe("PURCHASE");
    expect(mappings.adrollActionCategory("view_through")).toBe("DEFAULT");
    expect(mappings.adrollActionCategory("toString")).toBe("DEFAULT");
    expect(mappings.adrollActionName("view_through")).toBe("Conversions (view-through)");
    expect(mappings.adrollActionName("other")).toBe("other");
  });
});

describe.runIf(adminUrl)("adroll mappings, loaded", () => {
  const A = randomUUID();
  const B = randomUUID();
  const adrollA = randomUUID();
  const adrollB = randomUUID();
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let c: Connection;
  const march = { from: "2026-03-01", to: "2026-03-02" };
  const land = async (ws: string, conn: string, stream: string, key: string[], rows: object[]) => {
    await rawDestination({
      db: c,
      workspaceId: ws,
      runId: randomUUID(),
      streams: [{ name: stream, key }],
    }).replaceWindow(conn, stream, march, rows as never);
    const load = mappings.windowLoaderFor("adroll", stream);
    if (!load) throw new Error(stream);
    return load({
      db: c,
      workspaceId: ws,
      connectionId: conn,
      stream,
      window: march,
      runId: randomUUID(),
      sourceTz: "UTC",
    });
  };

  beforeAll(async () => {
    db = await migratedDatabase("backcast_wh_adroll_mappings");
    c = connect(db.appUrl, { max: 2 });
    for (const [ws, slug, conn] of [
      [A, "alpha", adrollA],
      [B, "bravo", adrollB],
    ] as const) {
      const brand = randomUUID();
      await c.tenant.withWorkspace(ws, async (tx) => {
        await tx.insert(workspaces).values({ id: ws, name: slug, slug });
        await tx.insert(brands).values({
          workspaceId: ws,
          id: brand,
          name: slug,
          reportingTimeZone: "America/Denver",
          reportingCurrency: "USD",
        });
        await tx.insert(connections).values({
          workspaceId: ws,
          id: conn,
          brandId: brand,
          provider: "adroll",
          externalAccountId: `${slug}-adroll`,
          name: slug,
        });
      });
    }
  });

  afterAll(async () => {
    await c?.close();
    await db?.drop();
  });

  it("loads campaign facts and names, and keeps them to their workspace", async () => {
    expect(
      await land(
        A,
        adrollA,
        "campaign_report_daily",
        ["campaignId"],
        [report(), report({ date: "2026-03-02", spend: "10" })],
      ),
    ).toBe(2);
    const facts = await c.tenant.withWorkspace(A, (tx) =>
      tx
        .select({ date: adCampaignDaily.date, spend: adCampaignDaily.spend })
        .from(adCampaignDaily)
        .where(eq(adCampaignDaily.connectionId, adrollA))
        .orderBy(asc(adCampaignDaily.date)),
    );
    expect(facts).toEqual([
      { date: "2026-03-01", spend: "43.170000" },
      { date: "2026-03-02", spend: "10.000000" },
    ]);
    const names = await c.tenant.withWorkspace(A, (tx) =>
      tx.select({ name: adCampaigns.name }).from(adCampaigns),
    );
    expect(names).toEqual([{ name: "Demo Retargeting" }]);
    expect(await c.tenant.withWorkspace(B, (tx) => tx.select().from(adCampaignDaily))).toEqual([]);
  });

  it("loads click-through and view-through conversions as separate actions, named", async () => {
    expect(
      await land(
        A,
        adrollA,
        "campaign_actions_daily",
        ["campaignId", "actionType"],
        [action("click_through", "3", "189.99"), action("view_through", "2", "40.5")],
      ),
    ).toBe(2);
    const rows = await c.tenant.withWorkspace(A, (tx) =>
      tx
        .select({
          action: adConversionActionDaily.actionId,
          category: adConversionActionDaily.actionCategory,
          value: adConversionActionDaily.conversionsValue,
          name: adConversionActions.name,
        })
        .from(adConversionActionDaily)
        .innerJoin(
          adConversionActions,
          eq(adConversionActions.actionId, adConversionActionDaily.actionId),
        )
        .orderBy(asc(adConversionActionDaily.actionId)),
    );
    expect(rows).toEqual([
      {
        action: "click_through",
        category: "PURCHASE",
        value: "189.990000",
        name: "Conversions (click-through)",
      },
      {
        action: "view_through",
        category: "DEFAULT",
        value: "40.500000",
        name: "Conversions (view-through)",
      },
    ]);
    expect(
      await c.tenant.withWorkspace(B, (tx) => tx.select().from(adConversionActionDaily)),
    ).toEqual([]);
  });
});
