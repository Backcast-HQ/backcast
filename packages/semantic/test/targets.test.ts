// Targets in a query (ADR 0011): only the asked metrics, on engagements and efforts that run during
// the asked days, with each value in force then; a reader outside the team never sees an internal
// target, and another workspace sees none.
import { randomUUID } from "node:crypto";
import { QueryRequest, QueryResponse } from "@backcast/core";
import {
  brands,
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
const brand = randomUUID();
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
  const ask = (reader: "internal" | "shared", over: { from?: string; to?: string } = {}) =>
    c.tenant.withWorkspace(A, (tx) =>
      queryTargets(tx, {
        brandId: brand,
        metrics: ["revenue@shopify", "spend@google-ads", "roas@google-ads"],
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
      await tx.insert(brands).values({
        workspaceId: A,
        id: brand,
        name: "Store",
        reportingTimeZone: "UTC",
        reportingCurrency: "USD",
      });
      await tx.insert(engagements).values([
        {
          workspaceId: A,
          id: spring,
          brandId: brand,
          name: "Spring",
          startsOn: "2026-03-01",
          endsOn: "2026-05-31",
        },
        // Over before March: its targets don't apply to a March report.
        {
          workspaceId: A,
          id: winter,
          brandId: brand,
          name: "Winter",
          startsOn: "2025-12-01",
          endsOn: "2026-02-28",
        },
      ]);
      // Archived, with an effort still active inside it: its targets are history too.
      await tx.insert(engagements).values({
        workspaceId: A,
        id: holiday,
        brandId: brand,
        name: "Holiday",
        status: "archived",
      });
      await tx.insert(efforts).values({
        workspaceId: A,
        id: bfSearch,
        brandId: brand,
        engagementId: holiday,
        name: "BF search",
        channel: "paid_search",
        origin: "discovered",
      });
      await tx.insert(efforts).values({
        workspaceId: A,
        id: search,
        brandId: brand,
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
        brandId: brand,
        metricKey: "revenue@shopify",
        rule: "reach",
        period: "month",
        ...over,
      });
      await tx.insert(targets).values([
        target(revenueTarget, {
          engagementId: spring,
          reads: "brand",
          visibility: "shared",
          isPrimary: true,
        }),
        target(spendTarget, {
          engagementId: spring,
          reads: "brand",
          metricKey: "spend@google-ads",
          rule: "stay_below",
        }),
        target(winterTarget, { engagementId: winter, reads: "brand", visibility: "shared" }),
        // On an archived effort: history, not a goal to report against.
        target(effortTarget, { effortId: search, visibility: "shared" }),
        target(bfTarget, {
          effortId: bfSearch,
          visibility: "shared",
          metricKey: "spend@google-ads",
        }),
        // Set on gross sales: it doesn't measure the default net rows.
        target(grossTarget, {
          engagementId: spring,
          reads: "brand",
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
        metric: "revenue@shopify",
        rule: "reach",
        period: "month",
        visibility: "shared",
        primary: true,
        engagement_id: spring,
        effort_id: null,
        reads: "brand",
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

  it("never gives a reader outside the team an internal target", async () => {
    expect((await ask("shared")).map((t) => t.id)).toEqual([revenueTarget]);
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
        brandId: brand,
        metrics: ["revenue@shopify"],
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
        brandId: brand,
        metrics: ["revenue@shopify"],
        from: "2026-03-01",
        to: "2026-03-31",
        reader: "internal",
      }),
    );
    expect(theirs).toEqual([]);
  });

  it("adds targets to a query response only when asked, brand-only by default", async () => {
    const request = (targets?: boolean) =>
      QueryRequest.parse({
        brand_id: brand,
        metrics: ["revenue@shopify", "spend@google-ads"],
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
