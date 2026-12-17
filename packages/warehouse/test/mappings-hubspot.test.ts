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
import { asc, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { checkWhMappings, mappings, rawDestination } from "../src/index.ts";

const deal = (over: object = {}) => ({
  date: "2026-03-01",
  dealId: "601",
  happenedAt: "2026-03-01T14:00:00.000Z",
  createdAt: "2026-03-01T14:00:00.000Z",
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
  emailName: "Demo newsletter",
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

  it("refuses an email with a negative or fractional count, or no id", () => {
    const ok = (over: object) => mappings.marketingEmailsDaily.safeParse(email(over)).success;
    expect(ok({})).toBe(true);
    expect(ok({ opens: -1 })).toBe(false);
    expect(ok({ clicks: 1.5 })).toBe(false);
    expect(ok({ emailId: "" })).toBe(false);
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

  it("loads marketing emails as email campaigns, with their names and no conversions", async () => {
    expect(
      await landWindow(
        "marketing_emails",
        ["emailId"],
        [email(), email({ date: "2026-03-02", emailId: "702", emailName: "Demo offer" })],
      ),
    ).toBe(2);
    const rows = await c.tenant.withWorkspace(ws, (tx) =>
      tx.select().from(emailCampaignDaily).orderBy(asc(emailCampaignDaily.campaignId)),
    );
    expect(rows[0]).toMatchObject({
      date: "2026-03-01",
      campaignId: "701",
      sendChannel: "email",
      sourceTz: "America/New_York",
      currency: "USD",
      recipients: 1000,
      delivered: 990,
      bounced: 10,
      opens: 300,
      clicks: 40,
      unsubscribes: 3,
      // HubSpot attributes no orders to an email: unknown, never 0 (ADR 0026).
      conversionMetricId: null,
      conversions: null,
      conversionValue: null,
    });
    expect(rows.map((r) => [r.date, r.campaignId])).toEqual([
      ["2026-03-01", "701"],
      ["2026-03-02", "702"],
    ]);
    const names = await c.tenant.withWorkspace(ws, (tx) =>
      tx
        .select({ id: emailCampaigns.campaignId, name: emailCampaigns.name })
        .from(emailCampaigns)
        .orderBy(asc(emailCampaigns.campaignId)),
    );
    expect(names).toEqual([
      { id: "701", name: "Demo newsletter" },
      { id: "702", name: "Demo offer" },
    ]);
    // Another workspace sees none of them.
    const other = randomUUID();
    expect(
      await c.tenant.withWorkspace(other, (tx) => tx.select().from(emailCampaignDaily)),
    ).toEqual([]);
    expect(await c.tenant.withWorkspace(other, (tx) => tx.select().from(emailCampaigns))).toEqual(
      [],
    );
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

  it("keeps a deal created before the retention floor, from its newest raw copy only", async () => {
    // Made in January 2025, so past both floors, and changed twice since: raw holds an older copy
    // past raw's floor, waiting for the daily job, and the newer one from the latest change.
    const groups = ["690"];
    const copy = (date: string, stageLabel: string) =>
      deal({
        date,
        dealId: "690",
        happenedAt: `${date}T15:00:00.000Z`,
        createdAt: "2025-01-15T15:00:00.000Z",
        pipelineId: "renewals",
        stageId: "won2",
        stageLabel,
      });
    const rawFrom = (keepFrom: string | null) =>
      rawDestination({
        db: c,
        workspaceId: ws,
        runId: runId(),
        keepFrom,
        streams: [{ name: "deals", key: ["dealId"], restateBy: "dealId" }],
      });
    await rawFrom(null).replaceGroups(conn, "deals", "dealId", groups, [
      copy("2026-01-05", "Renewing"),
    ] as never);
    await rawFrom("2026-02-01").replaceGroups(conn, "deals", "dealId", groups, [
      copy("2026-03-20", "Renewed"),
    ] as never);
    const load = () =>
      mappings.groupLoaderFor(
        "hubspot",
        "deals",
      )?.({
        db: c,
        workspaceId: ws,
        connectionId: conn,
        stream: "deals",
        groups,
        runId: runId(),
        sourceTz: "America/New_York",
        reportTz: "America/New_York",
        keepFrom: "2026-06-01",
        rawFrom: "2026-02-01",
      });
    expect(await load()).toBe(1);
    const deals = await c.tenant.withWorkspace(ws, (tx) =>
      tx.select().from(crmDeals).where(eq(crmDeals.dealId, "690")),
    );
    expect(deals.map((d) => [d.reportDate, d.closedReportDate])).toEqual([
      ["2025-01-15", "2026-03-09"],
    ]);
    const stages = await c.tenant.withWorkspace(ws, (tx) => tx.select().from(crmPipelines));
    expect(stages.find((s) => s.pipelineId === "renewals")?.stageLabel).toBe("Renewed");
    // Loading it again replaces it, never duplicates it.
    expect(await load()).toBe(1);
  });

  it("keeps a deal whose newest change raw didn't keep, being past raw's floor", async () => {
    const groups = ["691"];
    const copy = (date: string) =>
      deal({
        date,
        dealId: "691",
        happenedAt: `${date}T15:00:00.000Z`,
        createdAt: "2025-02-15T15:00:00.000Z",
      });
    const land = async (date: string, rawKeep: string | null) => {
      await rawDestination({
        db: c,
        workspaceId: ws,
        runId: runId(),
        keepFrom: rawKeep,
        streams: [{ name: "deals", key: ["dealId"], restateBy: "dealId" }],
      }).replaceGroups(conn, "deals", "dealId", groups, [copy(date)] as never);
      return mappings.groupLoaderFor(
        "hubspot",
        "deals",
      )?.({
        db: c,
        workspaceId: ws,
        connectionId: conn,
        stream: "deals",
        groups,
        runId: runId(),
        sourceTz: "America/New_York",
        reportTz: "America/New_York",
        rawFrom: rawKeep,
      });
    };
    expect(await land("2026-03-20", null)).toBe(1);
    // A search a day wide of its window reads a change from before raw's floor: raw drops it,
    // and the load leaves the deal's wh row be rather than delete it with nothing to put back.
    expect(await land("2026-01-31", "2026-02-01")).toBe(0);
    const deals = await c.tenant.withWorkspace(ws, (tx) =>
      tx.select().from(crmDeals).where(eq(crmDeals.dealId, "691")),
    );
    expect(deals.map((d) => d.reportDate)).toEqual(["2025-02-15"]);
  });
});
