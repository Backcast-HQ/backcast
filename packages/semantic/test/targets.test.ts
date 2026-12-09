// Targets in a query (ADR 0011): only the asked metrics, on engagements and efforts that run during
// the asked days, with each value in force then; a client-facing reader never sees an internal
// target, and another workspace sees none.
import { randomUUID } from "node:crypto";
import { QueryRequest, QueryResponse } from "@backcast/core";
import {
  clients,
  connect,
  efforts,
  engagements,
  targets,
  targetVersions,
  workspaces,
  type Connection,
} from "@backcast/db";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { queryTargets, runQuery } from "../src/index.ts";

const A = randomUUID();
const B = randomUUID();
const client = randomUUID();
const spring = randomUUID();
const winter = randomUUID();
const search = randomUUID();
const revenueTarget = randomUUID();
const spendTarget = randomUUID();
const winterTarget = randomUUID();
const effortTarget = randomUUID();
const holiday = randomUUID();
const bfSearch = randomUUID();
const bfTarget = randomUUID();
const grossTarget = randomUUID();

describe.runIf(adminUrl)("targets in a query", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let c: Connection;
  const ask = (reader: "internal" | "client", over: { from?: string; to?: string } = {}) =>
    c.tenant.withWorkspace(A, (tx) =>
      queryTargets(tx, {
        clientId: client,
        metrics: ["revenue", "spend", "roas"],
        from: over.from ?? "2026-03-01",
        to: over.to ?? "2026-03-31",
        reader,
      }),
    );

  beforeAll(async () => {
    db = await migratedDatabase("backcast_semantic_targets");
    c = connect(db.appUrl, { max: 2 });
    await c.tenant.withWorkspace(A, async (tx) => {
      await tx.insert(workspaces).values({ id: A, name: "a", slug: "st-a" });
      await tx.insert(clients).values({
        workspaceId: A,
        id: client,
        name: "Store",
        reportingTimeZone: "UTC",
        reportingCurrency: "USD",
      });
      await tx.insert(engagements).values([
        {
          workspaceId: A,
          id: spring,
          clientId: client,
          name: "Spring",
          startsOn: "2026-03-01",
          endsOn: "2026-05-31",
        },
        // Over before March: its targets don't apply to a March report.
        {
          workspaceId: A,
          id: winter,
          clientId: client,
          name: "Winter",
          startsOn: "2025-12-01",
          endsOn: "2026-02-28",
        },
      ]);
      // Archived, with an effort still active inside it: its targets are history too.
      await tx.insert(engagements).values({
        workspaceId: A,
        id: holiday,
        clientId: client,
        name: "Holiday",
        status: "archived",
      });
      await tx.insert(efforts).values({
        workspaceId: A,
        id: bfSearch,
        clientId: client,
        engagementId: holiday,
        name: "BF search",
        channel: "paid_search",
        origin: "discovered",
      });
      await tx.insert(efforts).values({
        workspaceId: A,
        id: search,
        clientId: client,
        name: "Brand search",
        channel: "paid_search",
        origin: "discovered",
        status: "archived",
      });
      const target = (
        id: string,
        over: Partial<typeof targets.$inferInsert>,
      ): typeof targets.$inferInsert => ({
        workspaceId: A,
        id,
        clientId: client,
        metricKey: "revenue",
        rule: "reach",
        period: "month",
        ...over,
      });
      await tx.insert(targets).values([
        target(revenueTarget, {
          engagementId: spring,
          reads: "client",
          visibility: "client",
          isPrimary: true,
        }),
        target(spendTarget, {
          engagementId: spring,
          reads: "client",
          metricKey: "spend",
          rule: "stay_below",
        }),
        target(winterTarget, { engagementId: winter, reads: "client", visibility: "client" }),
        // On an archived effort: history, not a goal to report against.
        target(effortTarget, { effortId: search, visibility: "client" }),
        target(bfTarget, { effortId: bfSearch, visibility: "client", metricKey: "spend" }),
        // Set on gross sales: it doesn't measure the default net rows.
        target(grossTarget, {
          engagementId: spring,
          reads: "client",
          period: "quarter",
          revenueBasis: "gross",
        }),
      ]);
      await tx.insert(targetVersions).values([
        {
          workspaceId: A,
          targetId: revenueTarget,
          validFrom: "2026-01-01",
          validTo: "2026-03-16",
          value: "40000",
        },
        { workspaceId: A, targetId: revenueTarget, validFrom: "2026-03-16", value: "45000.50" },
        { workspaceId: A, targetId: spendTarget, validFrom: "2026-03-01", value: "12000" },
        { workspaceId: A, targetId: winterTarget, validFrom: "2025-12-01", value: "1" },
        { workspaceId: A, targetId: effortTarget, validFrom: "2026-01-01", value: "1" },
        { workspaceId: A, targetId: bfTarget, validFrom: "2026-01-01", value: "1" },
        { workspaceId: A, targetId: grossTarget, validFrom: "2026-01-01", value: "1" },
      ]);
    });
    await c.tenant.withWorkspace(B, (tx) =>
      tx.insert(workspaces).values({ id: B, name: "b", slug: "st-b" }),
    );
  }, 120_000);

  afterAll(async () => {
    await c?.close();
    await db?.drop();
  });

  it("returns the running engagements' targets with each value in force", async () => {
    expect(await ask("internal")).toEqual([
      {
        id: revenueTarget,
        metric: "revenue",
        rule: "reach",
        period: "month",
        visibility: "client",
        primary: true,
        engagement_id: spring,
        effort_id: null,
        reads: "client",
        revenue_scope: null,
        revenue_basis: null,
        starts_on: "2026-03-01",
        ends_on: "2026-05-31",
        values: [
          { from: "2026-01-01", through: "2026-03-15", value: "40000" },
          { from: "2026-03-16", through: null, value: "45000.5" },
        ],
      },
      expect.objectContaining({ id: spendTarget, visibility: "internal", rule: "stay_below" }),
    ]);
  });

  it("never gives a client-facing reader an internal target", async () => {
    expect((await ask("client")).map((t) => t.id)).toEqual([revenueTarget]);
  });

  it("leaves out versions that ended before the days asked", async () => {
    const late = await ask("internal", { from: "2026-03-20", to: "2026-03-31" });
    expect(late.find((t) => t.id === revenueTarget)?.values).toEqual([
      { from: "2026-03-16", through: null, value: "45000.5" },
    ]);
  });

  it("leaves out targets on another revenue choice than the query's", async () => {
    const gross = await c.tenant.withWorkspace(A, (tx) =>
      queryTargets(tx, {
        clientId: client,
        metrics: ["revenue"],
        from: "2026-03-01",
        to: "2026-03-31",
        reader: "internal",
        revenueBasis: "gross",
      }),
    );
    // The gross target, and the one with no revenue choice, which applies to either.
    expect(gross.map((t) => t.id).sort()).toEqual([grossTarget, revenueTarget].sort());
  });

  it("shows another workspace nothing", async () => {
    const theirs = await c.tenant.withWorkspace(B, (tx) =>
      queryTargets(tx, {
        clientId: client,
        metrics: ["revenue"],
        from: "2026-03-01",
        to: "2026-03-31",
        reader: "internal",
      }),
    );
    expect(theirs).toEqual([]);
  });

  it("adds targets to a query response only when asked, client-only by default", async () => {
    const request = (targets?: boolean) =>
      QueryRequest.parse({
        client_id: client,
        metrics: ["revenue", "spend"],
        from: "2026-03-01",
        to: "2026-03-31",
        granularity: "total",
        ...(targets === undefined ? {} : { targets }),
      });
    const now = new Date("2026-04-10T12:00:00Z");
    const plain = await c.tenant.withWorkspace(A, (tx) => runQuery(tx, request(), { now }));
    expect(plain.targets).toBeUndefined();
    const asked = await c.tenant.withWorkspace(A, (tx) => runQuery(tx, request(true), { now }));
    expect(QueryResponse.parse(asked).targets?.map((t) => t.id)).toEqual([revenueTarget]);
    const team = await c.tenant.withWorkspace(A, (tx) =>
      runQuery(tx, request(true), { now, reader: "internal" }),
    );
    expect(team.targets?.map((t) => t.id)).toEqual([revenueTarget, spendTarget]);
  });
});
