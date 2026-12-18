// A past month's report is judged as of that month: open runs end on its last day, values set
// later don't apply, engagements archived since still show, targets set later don't.
import { randomUUID } from "node:crypto";
import {
  brands,
  connect,
  connections,
  memberships,
  users,
  workspaces,
  type Connection,
  type ScopedTx,
} from "@backcast/db";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import { createEngagement, createTarget, setTargetValue, updateEngagement } from "@backcast/goals";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadReport } from "../lib/report-data.ts";

const W = randomUUID();
const brand = randomUUID();
const user = randomUUID();
const NOW = new Date("2026-12-15T17:00:00Z");

describe.runIf(adminUrl)("loadReport", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let c: Connection;
  const inW = <T>(fn: (tx: ScopedTx) => Promise<T>) => c.tenant.withWorkspace(W, fn);
  const ids = { open: "", archived: "", whole: "", monthly: "", late: "" };

  beforeAll(async () => {
    db = await migratedDatabase("backcast_web_report");
    c = connect(db.appUrl, { max: 2 });
    await c.tenant.withUser(user, (tx) =>
      tx.insert(users).values({ id: user, email: "owner@example.com" }),
    );
    await inW(async (tx) => {
      await tx.insert(workspaces).values({ id: W, name: "w", slug: "report-w" });
      await tx.insert(brands).values({
        workspaceId: W,
        id: brand,
        name: "Store",
        reportingTimeZone: "UTC",
        reportingCurrency: "USD",
      });
      await tx.insert(memberships).values({ workspaceId: W, userId: user, role: "owner" });
      // The store: its revenue is Shopify's (ADR 0042).
      await tx.insert(connections).values({
        workspaceId: W,
        id: randomUUID(),
        brandId: brand,
        provider: "shopify",
        externalAccountId: "store",
        name: "Store",
      });
      const shared = {
        workspaceId: W,
        brandId: brand,
        metricKey: "revenue@shopify",
        rule: "reach" as const,
        visibility: "shared" as const,
        createdBy: user,
      };
      ids.open = await createEngagement(tx, {
        workspaceId: W,
        brandId: brand,
        name: "Always on",
        startsOn: "2026-09-01",
      });
      ids.whole = await createTarget(tx, {
        ...shared,
        engagementId: ids.open,
        period: "whole",
        value: "100000",
        validFrom: "2026-09-01",
      });
      // Raised after November: November's report still judges against 100,000.
      await setTargetValue(tx, brand, ids.whole, "150000", "2026-12-03");
      ids.late = await createTarget(tx, {
        ...shared,
        engagementId: ids.open,
        period: "month",
        value: "5000",
        validFrom: "2026-12-05",
      });
      ids.archived = await createEngagement(tx, {
        workspaceId: W,
        brandId: brand,
        name: "Autumn",
        startsOn: "2026-10-01",
        endsOn: "2026-11-30",
      });
      ids.monthly = await createTarget(tx, {
        ...shared,
        engagementId: ids.archived,
        period: "month",
        value: "20000",
        validFrom: "2026-10-01",
      });
      await updateEngagement(tx, brand, ids.archived, { status: "archived" });
    });
  }, 120_000);

  afterAll(async () => {
    await c?.close();
    await db?.drop();
  });

  it("judges November as of November 30", async () => {
    const report = await inW((tx) =>
      loadReport(tx, brand, { month: "2026-11", internal: false }, NOW),
    );
    if (!report) throw new Error("no report");
    const names = report.engagements.map((e) => e.engagement.name).sort();
    // Archived since, but it ran in November.
    expect(names).toEqual(["Always on", "Autumn"]);
    const targetIds = report.engagements.flatMap((e) => e.targets.map((t) => t.id));
    // Set on December 5: it never applied to November.
    expect(targetIds).not.toContain(ids.late);
    expect(targetIds).toContain(ids.monthly);

    const whole = report.progress.get(ids.whole);
    expect(whole?.kind === "measured" && Number(whole.value)).toBe(100000);
    expect(whole).toMatchObject({
      kind: "measured",
      span: { from: "2026-09-01", to: "2026-11-30", ongoing: true },
    });
    const monthly = report.progress.get(ids.monthly);
    expect(monthly?.kind === "measured" && Number(monthly.value)).toBe(20000);
    expect(monthly).toMatchObject({
      kind: "measured",
      span: { from: "2026-11-01", to: "2026-11-30" },
    });
  });
});
