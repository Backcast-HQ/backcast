import { randomUUID } from "node:crypto";
import {
  brands,
  connect,
  connections,
  crmContactDaily,
  crmDeals,
  crmPipelines,
  emailCampaignDaily,
  emailCampaigns,
  workspaces,
  type Connection,
} from "@backcast/db";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import { asc } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { checkWhMappings, mappings, rawDestination } from "../src/index.ts";

const deal = (over: object = {}) => ({
  date: "2026-03-01",
  dealId: "601",
  happenedAt: "2026-03-01T14:00:00.000Z",
  deleted: false,
  closedAt: "2026-03-10T03:30:00.000Z",
  pipelineId: "default",
  pipelineLabel: "Sales Pipeline",
  stageId: "closedwon",
  stageLabel: "Closed won",
  isClosed: true,
  isWon: true,
  amount: "2500.5",
  currency: "USD",
  originalSource: "PAID_SOCIAL",
  ...over,
});

const email = (over: object = {}) => ({
  date: "2026-03-01",
  emailId: "701",
  emailName: "March newsletter",
  recipients: 1000,
  delivered: 990,
  bounced: 10,
  opens: 300,
  clicks: 40,
  unsubscribes: 3,
  currency: "USD",
  ...over,
});

describe("hubspot mappings", () => {
  it("keeps one stream per provider and table, groups included", () => {
    expect(() => checkWhMappings(mappings.allMappings)).not.toThrow();
  });

  it("refuses a won deal that isn't closed, a negative amount, and an empty stage", () => {
    const ok = (over: object) => mappings.dealRecord.safeParse(deal(over)).success;
    expect(ok({})).toBe(true);
    expect(ok({ isClosed: false })).toBe(false);
    expect(ok({ amount: "-1" })).toBe(false);
    expect(ok({ stageId: "" })).toBe(false);
    expect(
      mappings.dealRecord.safeParse({
        date: "2026-03-02",
        dealId: "601",
        happenedAt: "2026-03-02T00:00:00.000Z",
        deleted: true,
      }).success,
    ).toBe(true);
  });
});

describe.runIf(adminUrl)("hubspot mappings, loaded", () => {
  const ws = randomUUID();
  const conn = randomUUID();
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let c: Connection;
  const window = { from: "2026-03-01", to: "2026-03-02" };
  const runId = () => randomUUID();

  const landWindow = async (stream: string, key: string[], rows: object[]) => {
    await rawDestination({
      db: c,
      workspaceId: ws,
      runId: runId(),
      streams: [{ name: stream, key }],
    }).replaceWindow(conn, stream, window, rows as never);
    const load = mappings.windowLoaderFor("hubspot", stream);
    if (!load) throw new Error(stream);
    return load({
      db: c,
      workspaceId: ws,
      connectionId: conn,
      stream,
      window,
      runId: runId(),
      sourceTz: "America/New_York",
    });
  };

  const landDeals = async (
    rows: ({ dealId: string } & Record<string, unknown>)[],
    reportTz = "America/New_York",
  ) => {
    const groups = [...new Set(rows.map((r) => r.dealId))];
    await rawDestination({
      db: c,
      workspaceId: ws,
      runId: runId(),
      streams: [{ name: "deals", key: ["dealId"], restateBy: "dealId" }],
    }).replaceGroups(conn, "deals", "dealId", groups, rows as never);
    const load = mappings.groupLoaderFor("hubspot", "deals");
    if (!load) throw new Error("deals");
    return load({
      db: c,
      workspaceId: ws,
      connectionId: conn,
      stream: "deals",
      groups,
      runId: runId(),
      sourceTz: reportTz,
      reportTz,
    });
  };

  beforeAll(async () => {
    db = await migratedDatabase("backcast_wh_hubspot_mappings");
    c = connect(db.appUrl, { max: 2 });
    const brand = randomUUID();
    await c.tenant.withWorkspace(ws, async (tx) => {
      await tx.insert(workspaces).values({ id: ws, name: "alpha", slug: "alpha" });
      await tx.insert(brands).values({
        workspaceId: ws,
        id: brand,
        name: "alpha",
        reportingTimeZone: "America/New_York",
        reportingCurrency: "USD",
      });
      await tx.insert(connections).values({
        workspaceId: ws,
        id: conn,
        brandId: brand,
        provider: "hubspot",
        externalAccountId: "4000001",
        name: "alpha",
      });
    });
  });

  afterAll(async () => {
    await c?.close();
    await db?.drop();
  });

  it("loads contact counts by stage and source", async () => {
    expect(
      await landWindow(
        "contact_daily",
        ["lifecycleStage", "originalSource"],
        [
          {
            date: "2026-03-01",
            lifecycleStage: "lead",
            originalSource: "ORGANIC_SEARCH",
            contacts: 2,
          },
          { date: "2026-03-02", lifecycleStage: "", originalSource: "", contacts: 1 },
        ],
      ),
    ).toBe(2);
    const rows = await c.tenant.withWorkspace(ws, (tx) =>
      tx.select().from(crmContactDaily).orderBy(asc(crmContactDaily.date)),
    );
    expect(rows.map((r) => [r.date, r.lifecycleStage, r.contacts])).toEqual([
      ["2026-03-01", "lead", 2],
      ["2026-03-02", "", 1],
    ]);
  });

  it("lands a deal on the brand's days, renames its stage, and removes it on a tombstone", async () => {
    await landDeals([
      deal(),
      deal({ dealId: "602", isClosed: false, isWon: false, closedAt: null, amount: null }),
    ]);
    let rows = await c.tenant.withWorkspace(ws, (tx) =>
      tx.select().from(crmDeals).orderBy(asc(crmDeals.dealId)),
    );
    expect(
      rows.map((r) => [r.dealId, r.reportDate, r.closedReportDate, r.amount, r.currency]),
    ).toEqual([
      // 03:30 UTC on March 10 is March 9 in New York.
      ["601", "2026-03-01", "2026-03-09", "2500.500000", "USD"],
      ["602", "2026-03-01", null, null, null],
    ]);

    // The stage is renamed: the next change to a deal in it carries the new name.
    await landDeals([deal({ stageLabel: "Won" })]);
    const stages = await c.tenant.withWorkspace(ws, (tx) => tx.select().from(crmPipelines));
    expect(stages).toEqual([
      expect.objectContaining({ pipelineId: "default", stageId: "closedwon", stageLabel: "Won" }),
    ]);

    // Rebuilding 602 from its old raw row, read under the old name, leaves the newer name be.
    const load = mappings.groupLoaderFor("hubspot", "deals");
    await load?.({
      db: c,
      workspaceId: ws,
      connectionId: conn,
      stream: "deals",
      groups: ["602"],
      runId: runId(),
      sourceTz: "America/New_York",
      reportTz: "America/New_York",
      namesAreLatest: false,
    });
    const rebuilt = await c.tenant.withWorkspace(ws, (tx) => tx.select().from(crmPipelines));
    expect(rebuilt.map((s) => s.stageLabel)).toEqual(["Won"]);

    // HubSpot archived 601: its tombstone replaces the deal with nothing.
    await landDeals([
      { date: "2026-03-12", dealId: "601", happenedAt: "2026-03-12T10:00:00.000Z", deleted: true },
    ]);
    rows = await c.tenant.withWorkspace(ws, (tx) => tx.select().from(crmDeals));
    expect(rows.map((r) => r.dealId)).toEqual(["602"]);
  });

  it("loads a HubSpot email with no attributed conversions, never a false 0", async () => {
    expect(await landWindow("marketing_emails", ["emailId"], [email()])).toBe(1);
    const [row] = await c.tenant.withWorkspace(ws, (tx) => tx.select().from(emailCampaignDaily));
    expect(row).toMatchObject({
      campaignId: "701",
      sendChannel: "hubspot_email",
      recipients: 1000,
      conversionMetricId: null,
      conversions: null,
      conversionValue: null,
    });
    const names = await c.tenant.withWorkspace(ws, (tx) => tx.select().from(emailCampaigns));
    expect(names.map((n) => n.name)).toEqual(["March newsletter"]);
  });
});
