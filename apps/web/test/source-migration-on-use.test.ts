// Bare keys that come back after the move to sources (ADR 0042, Amended at build item 59): a report
// made from a template saved before metrics by source, or an older version restored, is moved to
// the brand's sources at once, as Backcast, with the job's own rewrite and offers. The builder's
// tab templates are shown as they'd read for the brand, with no offer made on a page view. No
// workspace touches another's report.
import { randomUUID } from "node:crypto";
import pg from "pg";
import {
  brands,
  connect,
  connections,
  createReport,
  getPublishedReport,
  getReport,
  listBlendOffers,
  publishReport,
  listReportHistory,
  memberships,
  restoreReportVersion,
  saveReport,
  users,
  workspaces,
  type Connection,
  type ScopedTx,
} from "@backcast/db";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { moveReportToSources, sourcedDefinitions } from "../lib/source-migration.ts";

const NOW = new Date("2026-12-01T12:00:00Z");
const A = randomUUID();
const B = randomUUID();
const user = randomUUID();
/** Shopify, Google Ads and Meta Ads. */
const brand = randomUUID();
/** Workspace B's brand, the same sources. */
const other = randomUUID();

const report = (modules: unknown[]) => ({
  version: 1,
  controls: [
    { id: "range", type: "date_range", default: "last_month", interactive: true },
    { id: "compare", type: "compare", default: "previous_period", interactive: true },
  ],
  tabs: [{ id: "t", name: "T", modules }],
});
type Stored = {
  tabs: { modules: { id: string; metrics?: string[]; offered_blends?: unknown }[] }[];
};
const modulesOf = (definition: unknown) => (definition as Stored).tabs.flatMap((t) => t.modules);
/** What a template saved before metrics by source holds. */
const BARE = [{ id: "k", type: "kpis", metrics: ["spend", "revenue"] }];

describe.runIf(adminUrl)("bare keys brought back after the move to sources", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let c: Connection;
  const inWs = <T>(ws: string, fn: (tx: ScopedTx) => Promise<T>) => c.tenant.withWorkspace(ws, fn);
  const ref = (ws: string, id: string) => ({ workspaceId: ws, id, reportingTimeZone: "UTC" });

  beforeAll(async () => {
    vi.stubEnv("BACKCAST_SOURCED_METRICS", "on");
    db = await migratedDatabase("backcast_web_source_migration_on_use");
    c = connect(db.appUrl, { max: 2 });
    const admin = new pg.Client({ connectionString: db.url });
    await admin.connect();
    await admin.query(
      "select ensure_month_partitions('wh.ad_campaign_daily'::regclass, '2026-11-01', '2026-11-30')",
    );
    await admin.end();
    await c.tenant.withUser(user, (tx) =>
      tx.insert(users).values({ id: user, email: "owner@example.com" }),
    );
    for (const [ws, slug, id] of [
      [A, "use-a", brand],
      [B, "use-b", other],
    ] as const) {
      await inWs(ws, async (tx) => {
        await tx.insert(workspaces).values({ id: ws, name: slug, slug });
        await tx.insert(memberships).values({ workspaceId: ws, userId: user, role: "owner" });
        await tx.insert(brands).values({
          workspaceId: ws,
          id,
          name: slug,
          reportingTimeZone: "UTC",
          reportingCurrency: "USD",
          businessType: "online_store",
        });
        for (const provider of ["shopify", "google-ads", "meta-ads"]) {
          await tx.insert(connections).values({
            workspaceId: ws,
            id: randomUUID(),
            brandId: id,
            provider,
            externalAccountId: `${provider}-${id}`,
            name: provider,
          });
        }
      });
    }
  }, 120_000);

  afterEach(() => {
    vi.stubEnv("BACKCAST_SOURCED_METRICS", "on");
  });

  afterAll(async () => {
    vi.unstubAllEnvs();
    await c?.close();
    await db?.drop();
  });

  const fromTemplate = (ws: string, brandId: string, name: string) =>
    inWs(ws, (tx) => createReport(tx, { brandId, name, definition: report(BARE), userId: user }));

  it("moves a report made from an old template, as Backcast, with the blend offered", async () => {
    const made = await fromTemplate(A, brand, "From a template");
    expect(await inWs(A, (tx) => moveReportToSources(tx, ref(A, brand), made.id, NOW))).toBe(true);
    const { draft, history, offers } = await inWs(A, async (tx) => ({
      draft: modulesOf((await getReport(tx, brand, made.id))?.definition),
      history: await listReportHistory(tx, brand, made.id),
      offers: await listBlendOffers(tx, brand, "open"),
    }));
    expect(draft).toEqual([
      {
        id: "k",
        type: "kpis",
        metrics: ["spend@google-ads", "spend@meta-ads", "revenue@shopify"],
        offered_blends: [
          {
            blend: "total_ad_spend",
            metric: "spend",
            parts: ["spend@google-ads", "spend@meta-ads"],
            module: "k",
          },
        ],
      },
    ]);
    // The member made it; Backcast moved it.
    expect(history.map((h) => [h.byBackcast, h.savedBy])).toEqual([
      [true, null],
      [false, "owner@example.com"],
    ]);
    expect(offers.find((o) => o.blend.key === "total_ad_spend")).toMatchObject({
      origin: "migration",
      replaces: { metric: "spend", revenue_scope: "whole_store" },
    });
    // Nothing bare is left: a second move changes nothing.
    expect(await inWs(A, (tx) => moveReportToSources(tx, ref(A, brand), made.id, NOW))).toBe(false);
  });

  it("moves an older version restored, after the member's restore", async () => {
    const made = await fromTemplate(A, brand, "Restored");
    const entries = await inWs(A, async (tx) => {
      // The report as moved, then a restore of its first entry, which read bare keys.
      await moveReportToSources(tx, ref(A, brand), made.id, NOW);
      const now = await getReport(tx, brand, made.id);
      await saveReport(tx, {
        brandId: brand,
        id: made.id,
        name: "Restored",
        definition: report([{ id: "k", type: "kpis", metrics: ["revenue@shopify"] }]),
        loadedAt: now?.updatedAt ?? new Date(),
        userId: user,
      });
      return listReportHistory(tx, brand, made.id);
    });
    const first = entries.at(-1);
    const restored = await inWs(A, async (tx) => {
      const current = await getReport(tx, brand, made.id);
      const back = await restoreReportVersion(tx, {
        brandId: brand,
        id: made.id,
        entryId: first?.id ?? "",
        loadedAt: current?.updatedAt ?? new Date(),
        userId: user,
      });
      expect(modulesOf(back?.definition)[0]?.metrics).toEqual(["spend", "revenue"]);
      await moveReportToSources(tx, ref(A, brand), made.id, NOW);
      return {
        draft: modulesOf((await getReport(tx, brand, made.id))?.definition),
        history: await listReportHistory(tx, brand, made.id),
      };
    });
    expect(restored.draft[0]?.metrics).toEqual([
      "spend@google-ads",
      "spend@meta-ads",
      "revenue@shopify",
    ]);
    expect(restored.history.slice(0, 2)).toMatchObject([
      { byBackcast: true, savedBy: null, restoredFrom: null },
      { byBackcast: false, restoredFrom: first?.id },
    ]);
  });

  it("moves only the draft: what readers see changes when someone publishes", async () => {
    const made = await fromTemplate(A, brand, "Published bare");
    const after = await inWs(A, async (tx) => {
      await publishReport(tx, {
        brandId: brand,
        id: made.id,
        loadedAt: made.updatedAt,
        userId: user,
      });
      await moveReportToSources(tx, ref(A, brand), made.id, NOW);
      return {
        draft: modulesOf((await getReport(tx, brand, made.id))?.definition),
        published: await getPublishedReport(tx, brand, made.id),
      };
    });
    expect(after.draft[0]?.metrics).toContain("revenue@shopify");
    expect(after.published?.version).toBe(1);
    expect(modulesOf(after.published?.definition)[0]?.metrics).toEqual(["spend", "revenue"]);
  });

  it("shows tab templates as they'd read for the brand, making no offer on a page view", async () => {
    const before = await inWs(A, (tx) => listBlendOffers(tx, brand));
    const [tab, sourced] = await inWs(A, (tx) =>
      sourcedDefinitions(
        tx,
        ref(A, brand),
        [report([{ id: "k", type: "kpis", metrics: ["spend", "clicks"] }]), report(BARE)],
        NOW,
      ),
    );
    expect(modulesOf(tab)).toEqual([
      {
        id: "k",
        type: "kpis",
        metrics: ["spend@google-ads", "spend@meta-ads", "clicks@google-ads", "clicks@meta-ads"],
        // Total ad spend is already offered (the test above); clicks would be, but not on a view.
        offered_blends: [
          {
            blend: "total_ad_spend",
            metric: "spend",
            parts: ["spend@google-ads", "spend@meta-ads"],
            module: "k",
          },
        ],
      },
    ]);
    expect(modulesOf(sourced)[0]?.metrics).toEqual([
      "spend@google-ads",
      "spend@meta-ads",
      "revenue@shopify",
    ]);
    expect(await inWs(A, (tx) => listBlendOffers(tx, brand))).toEqual(before);
  });

  it("leaves everything as it was with sourced metrics off", async () => {
    vi.stubEnv("BACKCAST_SOURCED_METRICS", "");
    const made = await fromTemplate(A, brand, "Flag off");
    expect(await inWs(A, (tx) => moveReportToSources(tx, ref(A, brand), made.id, NOW))).toBe(false);
    const definitions = [report(BARE)];
    expect(await inWs(A, (tx) => sourcedDefinitions(tx, ref(A, brand), definitions, NOW))).toEqual(
      definitions,
    );
  });

  it("never moves another workspace's report", async () => {
    const theirs = await fromTemplate(B, other, "Theirs");
    expect(await inWs(A, (tx) => moveReportToSources(tx, ref(A, other), theirs.id, NOW))).toBe(
      false,
    );
    expect(await inWs(A, (tx) => moveReportToSources(tx, ref(A, brand), theirs.id, NOW))).toBe(
      false,
    );
    const still = await inWs(B, (tx) => getReport(tx, other, theirs.id));
    expect(modulesOf(still?.definition)[0]?.metrics).toEqual(["spend", "revenue"]);
    expect(await inWs(B, (tx) => listBlendOffers(tx, other))).toEqual([]);
  });
});
