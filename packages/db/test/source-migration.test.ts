// What the move to sources records (ADR 0042, migration 0084): a report rewritten by one rule in
// its draft, its published version and its lock, as Backcast's or a member's; a target's change
// log; an offer's old metric and value; and each brand migrated once. One workspace never sees or
// changes another's.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { BlendInput } from "@backcast/core";
import {
  brands,
  connect,
  createReport,
  engagements,
  getPublishedReport,
  getReport,
  listBlendOffers,
  listReportHistory,
  listTargetChanges,
  memberships,
  offerBlend,
  publishReport,
  recordSourceMigration,
  recordTargetChange,
  rewriteReport,
  saveReport,
  sourceMigrationOf,
  targets,
  users,
  workspaces,
  type BlendCheck,
  type Connection,
  type ScopedTx,
} from "../src/index.ts";
import { adminUrl, migratedDatabase } from "./support.ts";

const A = randomUUID();
const B = randomUUID();
const userA = randomUUID();
const userB = randomUUID();
const brandA = randomUUID();
const brandB = randomUUID();
const engagementA = randomUUID();
const targetA = randomUUID();

const ok: BlendCheck = () => null;
const kpis = (metrics: string[]) => ({
  version: 1,
  controls: [
    { id: "range", type: "date_range", default: "last_month", interactive: true },
    { id: "compare", type: "compare", default: "previous_period", interactive: true },
  ],
  tabs: [{ id: "t", name: "T", modules: [{ id: "k", type: "kpis", metrics }] }],
});
const metricsOf = (definition: unknown) =>
  (definition as { tabs: { modules: { metrics: string[] }[] }[] }).tabs[0]?.modules[0]?.metrics;
/** The rule the job applies, here: bare keys become Meta's, and sourced ones stay. */
const toMeta = (definition: unknown) => {
  const metrics = metricsOf(definition) ?? [];
  return metrics.some((m) => !m.includes("@"))
    ? kpis(metrics.map((m) => (m.includes("@") ? m : `${m}@meta-ads`)))
    : definition;
};

describe.runIf(adminUrl)("the move to sources' records", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let conn: Connection;
  const inA = <T>(fn: (tx: ScopedTx) => Promise<T>) => conn.tenant.withWorkspace(A, fn);
  const inB = <T>(fn: (tx: ScopedTx) => Promise<T>) => conn.tenant.withWorkspace(B, fn);

  beforeAll(async () => {
    db = await migratedDatabase("backcast_source_migration");
    conn = connect(db.appUrl, { max: 4 });
    for (const [user, email] of [
      [userA, "a@example.com"],
      [userB, "b@example.com"],
    ] as const) {
      await conn.tenant.withUser(user, (tx) => tx.insert(users).values({ id: user, email }));
    }
    for (const [ws, slug, brand, user] of [
      [A, "alpha", brandA, userA],
      [B, "bravo", brandB, userB],
    ] as const) {
      await conn.tenant.withWorkspace(ws, async (tx) => {
        await tx.insert(workspaces).values({ id: ws, name: slug, slug });
        await tx.insert(brands).values({
          workspaceId: ws,
          id: brand,
          name: slug,
          reportingTimeZone: "UTC",
          reportingCurrency: "USD",
        });
        await tx.insert(memberships).values({ workspaceId: ws, userId: user, role: "admin" });
      });
    }
    await inA(async (tx) => {
      await tx
        .insert(engagements)
        .values({ workspaceId: A, id: engagementA, brandId: brandA, name: "Spring" });
      await tx.insert(targets).values({
        workspaceId: A,
        id: targetA,
        brandId: brandA,
        engagementId: engagementA,
        metricKey: "spend@meta-ads",
        rule: "stay_below",
        period: "month",
        reads: "brand",
      });
    });
  }, 120_000);

  afterAll(async () => {
    await conn?.close();
    await db?.drop();
  });

  it("rewrites the published version and the draft apart, as Backcast, never publishing a draft", async () => {
    const made = await inA((tx) =>
      createReport(tx, {
        brandId: brandA,
        name: "Paid",
        definition: kpis(["spend"]),
        userId: userA,
      }),
    );
    const published = await inA((tx) =>
      publishReport(tx, { brandId: brandA, id: made.id, loadedAt: made.updatedAt, userId: userA }),
    );
    // Unpublished work in the draft: clicks added, not yet for readers.
    await inA((tx) =>
      saveReport(tx, {
        brandId: brandA,
        id: made.id,
        name: "Paid",
        definition: kpis(["spend", "clicks"]),
        loadedAt: published?.updatedAt ?? new Date(),
        userId: userA,
      }),
    );
    const done = await inA((tx) =>
      rewriteReport(tx, { brandId: brandA, id: made.id, by: null, rewrite: toMeta }),
    );
    expect(done).toEqual({ draft: true, published: true });
    const [draft, shown, history] = await inA((tx) =>
      Promise.all([
        getReport(tx, brandA, made.id),
        getPublishedReport(tx, brandA, made.id),
        listReportHistory(tx, brandA, made.id),
      ]),
    );
    expect(metricsOf(shown?.definition)).toEqual(["spend@meta-ads"]);
    expect(shown?.version).toBe(2);
    expect(metricsOf(draft?.definition)).toEqual(["spend@meta-ads", "clicks@meta-ads"]);
    expect(draft?.updatedBy).toBeNull();
    expect(history.slice(0, 2)).toMatchObject([
      { version: null, savedBy: null, byBackcast: true },
      { version: 2, savedBy: null, byBackcast: true },
    ]);
    expect(history.slice(2).every((e) => !e.byBackcast && e.savedBy === "a@example.com")).toBe(
      true,
    );

    // Run again, nothing is left to change.
    expect(
      await inA((tx) =>
        rewriteReport(tx, { brandId: brandA, id: made.id, by: null, rewrite: toMeta }),
      ),
    ).toEqual({ draft: false, published: false });
    expect(await inA((tx) => listReportHistory(tx, brandA, made.id))).toHaveLength(history.length);
  });

  it("rewrites as a member when one made the choice, and a draft equal to its version once", async () => {
    const made = await inA((tx) =>
      createReport(tx, {
        brandId: brandA,
        name: "Same",
        definition: kpis(["spend"]),
        userId: userA,
      }),
    );
    await inA((tx) =>
      publishReport(tx, { brandId: brandA, id: made.id, loadedAt: made.updatedAt, userId: userA }),
    );
    await inA((tx) =>
      rewriteReport(tx, { brandId: brandA, id: made.id, by: userA, rewrite: toMeta }),
    );
    const history = await inA((tx) => listReportHistory(tx, brandA, made.id));
    expect(history[0]).toMatchObject({ version: 2, savedBy: "a@example.com", byBackcast: false });
    expect(history[1]).toMatchObject({ version: 1 });
  });

  it("rewrites only the brand's own reports, under row level security", async () => {
    const made = await inA((tx) =>
      createReport(tx, {
        brandId: brandA,
        name: "Mine",
        definition: kpis(["spend"]),
        userId: userA,
      }),
    );
    expect(
      await inB((tx) =>
        rewriteReport(tx, { brandId: brandA, id: made.id, by: null, rewrite: toMeta }),
      ),
    ).toBeNull();
    expect(metricsOf((await inA((tx) => getReport(tx, brandA, made.id)))?.definition)).toEqual([
      "spend",
    ]);
  });

  it("keeps a target's change log, a member's and Backcast's, for its own workspace only", async () => {
    await inA(async (tx) => {
      await recordTargetChange(tx, {
        targetId: targetA,
        detail: { action: "source", from: "spend", to: "spend@meta-ads" },
        by: null,
      });
      await recordTargetChange(tx, {
        targetId: targetA,
        detail: { action: "blend", from: "spend@meta-ads", to: "blend.total_ad_spend" },
        by: userA,
      });
    });
    const log = await inA((tx) => listTargetChanges(tx, brandA));
    expect(log.get(targetA)).toMatchObject([
      { detail: { action: "source" }, changedBy: null, byBackcast: true },
      { detail: { action: "blend" }, changedBy: "a@example.com", byBackcast: false },
    ]);
    expect((await inB((tx) => listTargetChanges(tx, brandA))).size).toBe(0);
    // Another workspace can't write into A's targets' logs: the foreign key finds no target.
    await expect(
      inB((tx) =>
        recordTargetChange(tx, {
          targetId: targetA,
          detail: { action: "effort", metric: "spend", sources: ["meta-ads", "google-ads"] },
          by: null,
        }),
      ),
    ).rejects.toThrow();
    // A detail that isn't one is never written.
    await expect(
      inA((tx) =>
        recordTargetChange(tx, {
          targetId: targetA,
          detail: { action: "waiting", metric: "Spend", sources: [], offer: null },
          by: null,
        }),
      ),
    ).rejects.toThrow();
  });

  it("keeps what an offer replaces and its old value, through a re-offer", async () => {
    const blend: BlendInput = {
      key: "cost_per_lead",
      label: "Cost per lead",
      direction: "down",
      definition: {
        kind: "ratio",
        numerator: ["spend@meta-ads"],
        denominator: ["leads@ga4"],
        multiplier: 1,
      },
    };
    const replaces = { metric: "cost_per_lead", revenue_scope: "whole_store" } as const;
    const previous = { from: "2026-11-01", to: "2026-11-30", value: "12.5", currency: "USD" };
    const base = {
      workspaceId: A,
      brandId: brandA,
      templateKey: null,
      origin: "migration",
    } as const;
    await inA((tx) => offerBlend(tx, { ...base, blend, replaces, previous }, ok));
    // Offered again without them (as setup does), they stay.
    await inA((tx) => offerBlend(tx, { ...base, origin: "setup", blend }, ok));
    expect(await inA((tx) => listBlendOffers(tx, brandA, "open"))).toMatchObject([
      { blend: { key: "cost_per_lead" }, replaces, previous },
    ]);
    expect(await inB((tx) => listBlendOffers(tx, brandA, "open"))).toEqual([]);
  });

  it("records a brand migrated once, seen only by its workspace", async () => {
    const summary = { reports: 1, targets: 2, waiting: 1, offers: ["mer"], dropped: [] };
    expect(await inA((tx) => recordSourceMigration(tx, brandA, summary))).toBe(true);
    expect(await inA((tx) => recordSourceMigration(tx, brandA, summary))).toBe(false);
    expect(await inA((tx) => sourceMigrationOf(tx, brandA))).toMatchObject({ summary });
    expect(await inB((tx) => sourceMigrationOf(tx, brandA))).toBeNull();
    expect(await inB((tx) => sourceMigrationOf(tx, brandB))).toBeNull();
  });
});
