// Choozle ad groups (line items) and their conversions (ADR 0035), mapped and loaded.
import { randomUUID } from "node:crypto";
import {
  adDetailActionDaily,
  adGroupDaily,
  adGroups,
  brands,
  connect,
  connections,
  workspaces,
  type Connection,
} from "@backcast/db";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mappings, rawDestination } from "../src/index.ts";

const ctx = { workspaceId: "ws", connectionId: "conn", runId: "run", sourceTz: "UTC" };
const adGroup = (over = {}) => ({
  date: "2026-03-01",
  campaignId: "9001",
  adGroupId: "90011",
  adGroupName: "Demo Line Item",
  impressions: 4000,
  clicks: 10,
  spend: "12.5",
  currency: "USD",
  ...over,
});
const action = (over = {}) => ({
  date: "2026-03-01",
  campaignId: "9001",
  adGroupId: "90011",
  actionType: "pixel_1_post_click",
  conversions: "1",
  conversionsValue: "40",
  currency: "USD",
  ...over,
});

describe("Choozle ad group mappings", () => {
  it("lands a line item with no video and no ad", () => {
    const [fact] = mappings.choozleAdGroups.map(
      mappings.choozleAdGroupReportDaily.parse(adGroup()),
      ctx,
    );
    expect(fact).toMatchObject({ adGroupId: "90011", spend: "12.5", conversions: null });
    expect(fact).not.toHaveProperty("videoViews");
    const [act] = mappings.choozleAdGroupActions.map(
      mappings.choozleAdGroupActionsDaily.parse(action()),
      ctx,
    );
    expect(act).toMatchObject({ adGroupId: "90011", adId: null, actionId: "pixel_1_post_click" });
    const [name] =
      mappings.choozleAdGroups.dimension?.map(
        mappings.choozleAdGroupReportDaily.parse(adGroup({ adGroupName: "" })),
        ctx,
      ) ?? [];
    expect(name).toMatchObject({ name: "Choozle ad group 90011" });
  });
});

describe.runIf(adminUrl)("Choozle ad group mappings, loaded", () => {
  const A = randomUUID();
  const B = randomUUID();
  const connA = randomUUID();
  const connB = randomUUID();
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let c: Connection;
  const window = { from: "2026-03-01", to: "2026-03-02" };
  const land = async (ws: string, conn: string, stream: string, key: string[], rows: object[]) => {
    await rawDestination({
      db: c,
      workspaceId: ws,
      runId: randomUUID(),
      streams: [{ name: stream, key }],
    }).replaceWindow(conn, stream, window, rows as never);
    const load = mappings.windowLoaderFor("choozle", stream);
    if (!load) throw new Error(stream);
    return load({
      db: c,
      workspaceId: ws,
      connectionId: conn,
      stream,
      window,
      runId: randomUUID(),
      sourceTz: "America/Denver",
    });
  };

  beforeAll(async () => {
    db = await migratedDatabase("backcast_wh_choozle_detail");
    c = connect(db.appUrl, { max: 2 });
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
          reportingTimeZone: "America/Denver",
          reportingCurrency: "USD",
        });
        await tx.insert(connections).values({
          workspaceId: ws,
          id: conn,
          brandId: brand,
          provider: "choozle",
          externalAccountId: `${slug}-choozle`,
          name: slug,
        });
      });
    }
  });

  afterAll(async () => {
    await c?.close();
    await db?.drop();
  });

  it("loads line items and their conversions, each workspace to itself", async () => {
    for (const [ws, conn, name, conversions] of [
      [A, connA, "Alpha item", "1"],
      [B, connB, "Bravo item", "4"],
    ] as const) {
      await land(
        ws,
        conn,
        "ad_group_report_daily",
        ["campaignId", "adGroupId"],
        [adGroup({ adGroupName: name })],
      );
      await land(
        ws,
        conn,
        "ad_group_actions_daily",
        ["campaignId", "adGroupId", "actionType"],
        [action({ conversions })],
      );
    }
    for (const [ws, name, conversions] of [
      [A, "Alpha item", "1.000000"],
      [B, "Bravo item", "4.000000"],
    ] as const) {
      const names = await c.tenant.withWorkspace(ws, (tx) => tx.select().from(adGroups));
      expect(names.map((n) => n.name)).toEqual([name]);
      const facts = await c.tenant.withWorkspace(ws, (tx) => tx.select().from(adGroupDaily));
      expect(facts).toEqual([expect.objectContaining({ spend: "12.500000", videoViews: null })]);
      const acts = await c.tenant.withWorkspace(ws, (tx) => tx.select().from(adDetailActionDaily));
      expect(acts).toEqual([expect.objectContaining({ adId: null, conversions })]);
    }
  });
});
