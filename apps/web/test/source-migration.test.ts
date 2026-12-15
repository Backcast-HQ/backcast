// The move to sources for saved reports (ADR 0042, Migration), on a database seeded like a real
// install: two workspaces, brands with several ad platforms or one, edited and unedited
// Dashboards, and reports with unpublished drafts. One source is rewritten in place; several are
// shown side by side with a blend offered, the old total beside it; an unedited Dashboard follows
// the brand's sources; everything is Backcast's; a second run changes nothing; and accepting or
// declining an offer settles the reports it was offered in. No workspace touches another's.
import { randomUUID } from "node:crypto";
import pg from "pg";
import {
  acceptBlendOffer,
  adCampaignDaily,
  brands,
  connect,
  connections,
  createReport,
  declineBlendOffer,
  effortLinks,
  ensureDashboard,
  getPublishedReport,
  getReport,
  listBlendOffers,
  listReportHistory,
  listTargetChanges,
  memberships,
  publishReport,
  saveReport,
  sourceMigrationOf,
  users,
  workspaces,
  type Connection,
  type ScopedTx,
} from "@backcast/db";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import {
  createEffort,
  createEngagement,
  createTarget,
  linkProviders,
  listTargets,
  type NewTarget,
} from "@backcast/goals";
import { dashboardDefinition } from "@backcast/reporting";
import { checkBlend } from "@backcast/semantic";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { pointTargetsAtAcceptedBlend } from "../lib/blend-targets.ts";
import { migrateAllBrands, migrateBrand, settleOfferedBlend } from "../lib/source-migration.ts";

const NOW = new Date("2026-12-01T12:00:00Z");
const A = randomUUID();
const B = randomUUID();
const user = randomUUID();
/** Shopify, GA4, Google Ads and Meta Ads; an edited Dashboard and a paid media report. */
const big = randomUUID();
/** Shopify and Meta Ads only; a Dashboard nobody edited. */
const small = randomUUID();
/** Workspace B's brand, the same sources as `big`. */
const other = randomUUID();
const run = randomUUID();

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

describe.runIf(adminUrl)("the move to sources for saved reports", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let c: Connection;
  const inWs = <T>(ws: string, fn: (tx: ScopedTx) => Promise<T>) => c.tenant.withWorkspace(ws, fn);
  const ids: Record<string, string> = {};
  const conn: Record<string, string> = {};

  const addSource = (ws: string, brandId: string, provider: string) => {
    const id = randomUUID();
    conn[`${brandId} ${provider}`] = id;
    return inWs(ws, (tx) =>
      tx.insert(connections).values({
        workspaceId: ws,
        id,
        brandId,
        provider,
        externalAccountId: `${provider}-${brandId}`,
        name: provider,
      }),
    );
  };
  const made = async (
    ws: string,
    brandId: string,
    name: string,
    published: unknown[],
    draft?: unknown[],
  ) =>
    inWs(ws, async (tx) => {
      const r = await createReport(tx, {
        brandId,
        name,
        definition: report(published),
        userId: user,
      });
      const p = await publishReport(tx, { brandId, id: r.id, loadedAt: r.updatedAt, userId: user });
      if (draft && p) {
        await saveReport(tx, {
          brandId,
          id: r.id,
          name,
          definition: report(draft),
          loadedAt: p.updatedAt,
          userId: user,
        });
      }
      return r.id;
    });
  const both = (ws: string, brandId: string, id: string) =>
    inWs(ws, async (tx) => ({
      draft: modulesOf((await getReport(tx, brandId, id))?.definition),
      published: modulesOf((await getPublishedReport(tx, brandId, id))?.definition),
      history: await listReportHistory(tx, brandId, id),
    }));

  beforeAll(async () => {
    vi.stubEnv("BACKCAST_SOURCED_METRICS", "on");
    db = await migratedDatabase("backcast_web_source_migration");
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
    for (const [ws, slug, list] of [
      [A, "mig-a", [big, small]],
      [B, "mig-b", [other]],
    ] as const) {
      await inWs(ws, async (tx) => {
        await tx.insert(workspaces).values({ id: ws, name: slug, slug });
        await tx.insert(memberships).values({ workspaceId: ws, userId: user, role: "owner" });
        for (const id of list) {
          await tx.insert(brands).values({
            workspaceId: ws,
            id,
            name: slug,
            reportingTimeZone: "UTC",
            reportingCurrency: "USD",
            businessType: "online_store",
          });
        }
      });
    }
    for (const p of ["shopify", "ga4", "google-ads", "meta-ads"]) {
      await addSource(A, big, p);
      await addSource(B, other, p);
    }
    for (const p of ["shopify", "meta-ads"]) await addSource(A, small, p);
    // November's spend: Google Ads 150, Meta Ads 80, so 230 added together.
    const row = (connectionId: string, date: string, spend: string) => ({
      workspaceId: A,
      connectionId,
      date,
      campaignId: `c-${connectionId.slice(0, 4)}`,
      sourceTz: "UTC",
      currency: "USD",
      impressions: 1000,
      clicks: 10,
      spend,
      runId: run,
    });
    await inWs(A, (tx) =>
      tx
        .insert(adCampaignDaily)
        .values([
          row(conn[`${big} google-ads`] ?? "", "2026-11-02", "100"),
          row(conn[`${big} google-ads`] ?? "", "2026-11-20", "50"),
          row(conn[`${big} meta-ads`] ?? "", "2026-11-03", "80"),
        ]),
    );

    // An edited Dashboard, a paid media report with a draft not yet published, and cost per lead.
    await inWs(A, (tx) =>
      ensureDashboard(tx, {
        brandId: big,
        name: "Dashboard",
        definition: report([{ id: "k", type: "kpis", metrics: ["revenue", "spend", "roas"] }]),
        userId: user,
      }),
    );
    ids.paid = await made(
      A,
      big,
      "Paid",
      [
        { id: "k", type: "kpis", metrics: ["spend", "clicks"] },
        { id: "s", type: "scorecard", metrics: ["spend"] },
        { id: "l", type: "kpis", metrics: ["cost_per_lead"] },
      ],
      [
        { id: "k", type: "kpis", metrics: ["spend", "clicks", "sessions"] },
        { id: "s", type: "scorecard", metrics: ["spend"] },
        { id: "l", type: "kpis", metrics: ["cost_per_lead"] },
      ],
    );
    // A Dashboard nobody edited: the starter as written before sources.
    await inWs(A, (tx) =>
      ensureDashboard(tx, {
        brandId: small,
        name: "Dashboard",
        definition: dashboardDefinition({ brandType: "online_store", dimensions: [] }),
        userId: user,
      }),
    );
    ids.smallPaid = await made(A, small, "Paid", [
      { id: "k", type: "kpis", metrics: ["spend", "roas", "revenue"] },
    ]);
    ids.other = await made(B, other, "Paid", [{ id: "k", type: "kpis", metrics: ["spend"] }]);

    // Targets on bare keys: the whole brand's, and efforts' with links on one platform or two.
    await inWs(A, async (tx) => {
      const engagement = await createEngagement(tx, { workspaceId: A, brandId: big, name: "Q4" });
      ids.engagement = engagement;
      const target = (metricKey: string, more: Partial<NewTarget> = {}) =>
        createTarget(tx, {
          workspaceId: A,
          brandId: big,
          ...(more.effortId ? {} : { engagementId: engagement }),
          metricKey,
          rule: "reach",
          period: "month",
          value: "100",
          validFrom: "2026-11-01",
          ...more,
        });
      for (const key of ["spend", "revenue", "sessions", "cost_per_lead"]) {
        ids[`t ${key}`] = await target(key);
      }
      const effort = async (name: string, providers: string[]) => {
        const id = await createEffort(tx, {
          workspaceId: A,
          brandId: big,
          name,
          channel: "paid_social",
          engagementId: engagement,
        });
        for (const p of providers) {
          await tx.insert(effortLinks).values({
            workspaceId: A,
            brandId: big,
            connectionId: conn[`${big} ${p}`] ?? "",
            objectType: "ad_campaign",
            externalId: `${name}-${p}`,
            effortId: id,
          });
        }
        return id;
      };
      const metaOnly = await effort("Meta only", ["meta-ads"]);
      const both = await effort("Both", ["meta-ads", "google-ads"]);
      ids["t effort meta"] = await target("spend", { effortId: metaOnly });
      ids["t effort both"] = await target("spend", { effortId: both });
    });
    await inWs(A, async (tx) => {
      const engagement = await createEngagement(tx, { workspaceId: A, brandId: small, name: "Q4" });
      ids["t small spend"] = await createTarget(tx, {
        workspaceId: A,
        brandId: small,
        engagementId: engagement,
        metricKey: "spend",
        rule: "reach",
        period: "month",
        value: "100",
        validFrom: "2026-11-01",
      });
    });
  }, 120_000);

  afterAll(async () => {
    vi.unstubAllEnvs();
    await c?.close();
    await db?.drop();
  });

  it("never moves another workspace's brand", async () => {
    await expect(
      inWs(A, (tx) =>
        migrateBrand(tx, { workspaceId: A, id: other, reportingTimeZone: "UTC" }, NOW),
      ),
    ).rejects.toThrow();
    expect((await both(B, other, ids.other ?? "")).published[0]?.metrics).toEqual(["spend"]);
  });

  it("moves every brand once, each in its own workspace", async () => {
    const moved = await migrateAllBrands({
      tenant: c.tenant,
      workspaceIds: async () => [A, B],
      now: () => NOW,
    });
    expect(moved).toBe(3);
    expect(await inWs(A, (tx) => sourceMigrationOf(tx, big))).toMatchObject({
      summary: { offers: ["cost_per_lead", "clicks", "mer", "total_ad_spend"].sort() },
    });
    expect((await both(B, other, ids.other ?? "")).published[0]?.metrics).toEqual([
      "spend@google-ads",
      "spend@meta-ads",
    ]);
  });

  it("rewrites the published version and the draft apart, side by side with the blends offered", async () => {
    const { draft, published, history } = await both(A, big, ids.paid ?? "");
    expect(published).toEqual([
      {
        id: "k",
        type: "kpis",
        metrics: ["spend@google-ads", "spend@meta-ads", "clicks@google-ads", "clicks@meta-ads"],
        offered_blends: [
          {
            blend: "total_ad_spend",
            metric: "spend",
            parts: ["spend@google-ads", "spend@meta-ads"],
            module: "k",
          },
          {
            blend: "clicks",
            metric: "clicks",
            parts: ["clicks@google-ads", "clicks@meta-ads"],
            module: "k",
          },
        ],
      },
      expect.objectContaining({ id: "s", metrics: ["spend@google-ads"] }),
      expect.objectContaining({ id: "s-2", metrics: ["spend@meta-ads"] }),
      expect.objectContaining({
        id: "l",
        metrics: ["spend@google-ads", "spend@meta-ads", "leads@ga4"],
      }),
    ]);
    // The draft's unpublished sessions are rewritten too, and stay unpublished.
    expect(draft[0]?.metrics).toContain("sessions@ga4");
    expect(published[0]?.metrics).not.toContain("sessions@ga4");
    expect(history.slice(0, 2)).toMatchObject([
      { version: null, byBackcast: true, savedBy: null },
      { version: 2, byBackcast: true, savedBy: null },
    ]);
  });

  it("offers each blend with what it replaces and the old total beside it", async () => {
    const offers = await inWs(A, (tx) => listBlendOffers(tx, big, "open"));
    const spend = offers.find((o) => o.blend.key === "total_ad_spend");
    expect(spend).toMatchObject({
      origin: "migration",
      templateKey: "total-ad-spend",
      replaces: { metric: "spend", revenue_scope: "whole_store" },
      previous: { from: "2026-11-01", to: "2026-11-30", currency: "USD" },
    });
    expect(Number(spend?.previous?.value)).toBe(230);
    expect(offers.find((o) => o.blend.key === "cost_per_lead")).toMatchObject({
      templateKey: null,
      blend: {
        label: "Cost per lead",
        definition: {
          kind: "ratio",
          numerator: ["spend@google-ads", "spend@meta-ads"],
          denominator: ["leads@ga4"],
        },
      },
    });
  });

  it("migrates an edited Dashboard like any report, and resets one nobody edited", async () => {
    const edited = await inWs(A, async (tx) => {
      const found = (await import("@backcast/db")).listReports(tx, big);
      return (await found).find((r) => r.dashboard)?.id ?? "";
    });
    expect((await both(A, big, edited)).published[0]?.metrics).toEqual([
      "revenue@shopify",
      "spend@google-ads",
      "spend@meta-ads",
    ]);
    const unedited = await inWs(A, async (tx) => {
      const found = (await import("@backcast/db")).listReports(tx, small);
      return (await found).find((r) => r.dashboard)?.id ?? "";
    });
    const reset = await both(A, small, unedited);
    expect(reset.published.flatMap((m) => m.metrics ?? [])).toContain("spend@meta-ads");
    expect(reset.published.some((m) => m.offered_blends)).toBe(false);
    expect(reset.history[0]).toMatchObject({ byBackcast: true });
    // Shopify and Meta are two sources: ROAS is offered as MER even with one ad platform.
    expect((await both(A, small, ids.smallPaid ?? "")).published[0]).toMatchObject({
      metrics: ["spend@meta-ads", "revenue@shopify"],
      offered_blends: [{ blend: "mer", metric: "roas", parts: [], module: "k" }],
    });
  });

  it("changes nothing when it runs again", async () => {
    const before = (await both(A, big, ids.paid ?? "")).history.length;
    expect(
      await migrateAllBrands({
        tenant: c.tenant,
        workspaceIds: async () => [A, B],
        now: () => NOW,
      }),
    ).toBe(0);
    // Even past the record: nothing is bare any more.
    await inWs(A, (tx) => tx.execute(`delete from source_migrations where brand_id = '${big}'`));
    expect(
      await migrateAllBrands({ tenant: c.tenant, workspaceIds: async () => [A], now: () => NOW }),
    ).toBe(1);
    expect((await both(A, big, ids.paid ?? "")).history).toHaveLength(before);
  });

  it("rewrites one-source targets and leaves the rest waiting, each change Backcast's", async () => {
    const keys = async (ws: string, brandId: string) =>
      inWs(ws, async (tx) =>
        Object.fromEntries(
          (await listTargets(tx, brandId, { reader: "internal", day: "2026-12-01" })).map((t) => [
            t.id,
            t.metricKey,
          ]),
        ),
      );
    const big_ = await keys(A, big);
    expect(big_[ids["t revenue"] ?? ""]).toBe("revenue@shopify");
    expect(big_[ids["t sessions"] ?? ""]).toBe("sessions@ga4");
    expect(big_[ids["t spend"] ?? ""]).toBe("spend");
    expect(big_[ids["t cost_per_lead"] ?? ""]).toBe("cost_per_lead");
    expect(big_[ids["t effort meta"] ?? ""]).toBe("spend@meta-ads");
    expect(big_[ids["t effort both"] ?? ""]).toBe("spend");
    expect((await keys(A, small))[ids["t small spend"] ?? ""]).toBe("spend@meta-ads");
    const log = await inWs(A, (tx) => listTargetChanges(tx, big));
    const only = (id: string) => log.get(ids[id] ?? "")?.map((e) => [e.byBackcast, e.detail]);
    expect(only("t revenue")).toEqual([
      [true, { action: "source", from: "revenue", to: "revenue@shopify" }],
    ]);
    expect(only("t spend")).toEqual([
      [
        true,
        {
          action: "waiting",
          metric: "spend",
          sources: ["google-ads", "meta-ads"],
          offer: "total_ad_spend",
        },
      ],
    ]);
    expect(only("t cost_per_lead")).toEqual([
      [
        true,
        {
          action: "waiting",
          metric: "cost_per_lead",
          sources: ["google-ads", "meta-ads", "ga4"],
          offer: "cost_per_lead",
        },
      ],
    ]);
    expect(only("t effort both")).toEqual([
      [true, { action: "effort", metric: "spend", sources: ["google-ads", "meta-ads"] }],
    ]);
    // Each workspace reads only its own efforts' links.
    const of = { engagementId: ids.engagement ?? "" };
    expect(await inWs(A, (tx) => linkProviders(tx, big, of))).toEqual(["google-ads", "meta-ads"]);
    expect(await inWs(B, (tx) => linkProviders(tx, big, of))).toEqual([]);
    // The run after the record was taken away found nothing left to rewrite; the first one did.
    expect(await inWs(A, (tx) => sourceMigrationOf(tx, small))).toMatchObject({
      summary: { targets: 1, waiting: 0 },
    });
  });

  it("puts an accepted blend where the metric was, and keeps the parts of a declined one", async () => {
    await inWs(A, async (tx) => {
      const offers = await listBlendOffers(tx, big, "open");
      const id = (key: string) => offers.find((o) => o.blend.key === key)?.id ?? "";
      await acceptBlendOffer(tx, id("total_ad_spend"), user, checkBlend);
      await settleOfferedBlend(tx, big, "total_ad_spend", "accepted", user);
      for (const key of ["total_ad_spend", "cost_per_lead"]) {
        const offer = offers.find((o) => o.blend.key === key);
        if (!offer) throw new Error(`no offer of ${key}`);
        if (key !== "total_ad_spend") await acceptBlendOffer(tx, offer.id, user, checkBlend);
        await pointTargetsAtAcceptedBlend(tx, big, { ...offer, key }, "2026-12-01", user);
      }
      await declineBlendOffer(tx, id("clicks"), user);
      await settleOfferedBlend(tx, big, "clicks", "declined", user);
    });
    const { published, history } = await both(A, big, ids.paid ?? "");
    expect(published.slice(0, 2)).toEqual([
      {
        id: "k",
        type: "kpis",
        metrics: ["blend.total_ad_spend", "clicks@google-ads", "clicks@meta-ads"],
      },
      expect.objectContaining({ id: "s", metrics: ["blend.total_ad_spend"] }),
    ]);
    expect(published.map((m) => m.id)).not.toContain("s-2");
    expect(history[0]).toMatchObject({ byBackcast: false, savedBy: "owner@example.com" });
    // The targets waiting for them read them now, each move the member's.
    const targets = await inWs(A, (tx) =>
      listTargets(tx, big, { reader: "internal", day: "2026-12-01" }),
    );
    const key = (id: string) => targets.find((t) => t.id === ids[id])?.metricKey;
    expect(key("t spend")).toBe("blend.total_ad_spend");
    expect(key("t cost_per_lead")).toBe("blend.cost_per_lead");
    expect(key("t effort both")).toBe("spend");
    const log = await inWs(A, (tx) => listTargetChanges(tx, big, [ids["t spend"] ?? ""]));
    expect(log.get(ids["t spend"] ?? "")?.at(-1)).toMatchObject({
      byBackcast: false,
      changedBy: "owner@example.com",
      detail: { action: "blend", from: "spend", to: "blend.total_ad_spend" },
    });
  });
});
