// Targets on one source or a team's blend (ADR 0042, step 7), against a real database: a sourced
// target reads only its source, a blend's reads the blend with its parts, and one still on a bare
// key that reads several sources isn't measured (`source_required`). Query answers carry sourced
// and blend targets as they carry others, shared ones only to a shared reader. A blend target
// reads its own workspace's blend, never another's.
import { randomUUID } from "node:crypto";
import { runQuery } from "@backcast/semantic";
import {
  adCampaignDaily,
  brands,
  connect,
  connections,
  createBlend,
  createCustomMetric,
  memberships,
  users,
  workspaces,
  type Connection,
  type ScopedTx,
} from "@backcast/db";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import {
  createEngagement,
  createTarget,
  listTargets,
  listTargetVersions,
  type TargetVersion,
} from "@backcast/goals";
import { checkBlend, checkCustomMetric } from "@backcast/semantic";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { loadTargetNames, loadTargetProgress } from "../lib/target-progress.ts";

const A = randomUUID();
const B = randomUUID();
const user = randomUUID();
const brand = randomUUID();
const brandB = randomUUID();
const google = randomUUID();
const meta = randomUUID();
const metaB = randomUUID();
const shop = randomUUID();
const run = randomUUID();
// Today is December 15th: November is over and judged whole.
const NOW = new Date("2026-12-15T17:00:00Z");
const TODAY = "2026-12-15";

const adRow = (workspaceId: string, connectionId: string, date: string, spend: string) => ({
  workspaceId,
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

describe.runIf(adminUrl)("targets on a source or a blend", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let c: Connection;
  const inWs = <T>(ws: string, fn: (tx: ScopedTx) => Promise<T>) => c.tenant.withWorkspace(ws, fn);
  const ids = { engagement: "", engagementB: "", sourced: "", blend: "", bare: "", one: "" };

  /** Each target of the workspace's brand with its progress, as the engagement page reads them. */
  const progress = (ws: string, brandId: string, sourced = true) =>
    inWs(ws, async (tx) => {
      const targets = await listTargets(tx, brandId, { reader: "internal", day: TODAY });
      const history = new Map<string, TargetVersion[]>();
      for (const t of targets) {
        history.set(t.id, await listTargetVersions(tx, brandId, t.id, { reader: "internal" }));
      }
      const owner = { startsOn: "2026-11-01", endsOn: "2026-11-30" };
      return loadTargetProgress(tx, brandId, targets, () => owner, history, {
        today: TODAY,
        now: NOW,
        sourced,
      });
    });

  beforeAll(async () => {
    db = await migratedDatabase("backcast_web_target_sources");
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
    for (const [ws, b, accounts] of [
      [
        A,
        brand,
        [
          [google, "google-ads"],
          [meta, "meta-ads"],
          [shop, "shopify"],
        ],
      ],
      [B, brandB, [[metaB, "meta-ads"]]],
    ] as const) {
      await inWs(ws, async (tx) => {
        await tx
          .insert(workspaces)
          .values({ id: ws, name: ws.slice(0, 8), slug: `t${ws.slice(0, 8)}` });
        await tx.insert(memberships).values({ workspaceId: ws, userId: user, role: "owner" });
        await tx.insert(brands).values({
          workspaceId: ws,
          id: b,
          name: "brand",
          reportingTimeZone: "UTC",
          reportingCurrency: "USD",
        });
        await tx.insert(connections).values(
          accounts.map(([id, provider]) => ({
            workspaceId: ws,
            id,
            brandId: b,
            provider,
            externalAccountId: id,
            name: provider,
            accountTimeZone: "UTC",
          })),
        );
      });
    }
    await inWs(A, (tx) =>
      tx
        .insert(adCampaignDaily)
        .values([
          adRow(A, google, "2026-11-02", "100"),
          adRow(A, google, "2026-11-20", "50"),
          adRow(A, meta, "2026-11-03", "60"),
          adRow(A, meta, "2026-11-21", "20"),
        ]),
    );
    await inWs(B, (tx) => tx.insert(adCampaignDaily).values(adRow(B, metaB, "2026-11-03", "9")));

    const blend = {
      key: "total_ad_spend",
      label: "Total ad spend",
      direction: "neutral" as const,
      definition: { kind: "sum" as const, parts: ["spend@google-ads", "spend@meta-ads"] },
    };
    await inWs(A, async (tx) => {
      await createBlend(tx, { workspaceId: A, brandId: brand, userId: user, blend }, checkBlend);
      ids.engagement = await createEngagement(tx, {
        workspaceId: A,
        brandId: brand,
        name: "Autumn",
        startsOn: "2026-11-01",
        endsOn: "2026-11-30",
      });
      const target = {
        workspaceId: A,
        brandId: brand,
        engagementId: ids.engagement,
        rule: "stay_below" as const,
        period: "month" as const,
        validFrom: "2026-11-01",
      };
      ids.sourced = await createTarget(tx, {
        ...target,
        metricKey: "spend@meta-ads",
        value: "100.000000",
        visibility: "shared",
        createdBy: user,
      });
      ids.blend = await createTarget(tx, {
        ...target,
        metricKey: "blend.total_ad_spend",
        value: "250",
      });
      ids.bare = await createTarget(tx, { ...target, metricKey: "spend", value: "250" });
      ids.one = await createTarget(tx, { ...target, metricKey: "revenue", value: "1000" });
    });
    // Workspace B's blend of the same key adds only its Meta spend.
    await inWs(B, async (tx) => {
      await createBlend(
        tx,
        {
          workspaceId: B,
          brandId: brandB,
          userId: user,
          blend: { ...blend, definition: { kind: "sum", parts: ["spend@meta-ads"] } },
        },
        checkBlend,
      );
      ids.engagementB = await createEngagement(tx, {
        workspaceId: B,
        brandId: brandB,
        name: "Autumn",
        startsOn: "2026-11-01",
        endsOn: "2026-11-30",
      });
      await createTarget(tx, {
        workspaceId: B,
        brandId: brandB,
        engagementId: ids.engagementB,
        metricKey: "blend.total_ad_spend",
        rule: "stay_below",
        period: "month",
        value: "250",
        validFrom: "2026-11-01",
      });
    });
  }, 120_000);

  afterAll(async () => {
    await c?.close();
    await db?.drop();
  });

  it("measures a sourced target on its one source", async () => {
    const view = (await progress(A, brand)).get(ids.sourced);
    expect(view).toMatchObject({
      kind: "measured",
      actual: "80",
      value: "100.000000",
      cumulative: true,
      progress: { status: "met" },
    });
    expect(view && "parts" in view ? view.parts : undefined).toBeUndefined();
  });

  it("measures a blend target with each part's value", async () => {
    expect((await progress(A, brand)).get(ids.blend)).toMatchObject({
      kind: "measured",
      actual: "230",
      cumulative: true,
      progress: { status: "met" },
      parts: [
        { key: "spend@google-ads", value: "150" },
        { key: "spend@meta-ads", value: "80" },
      ],
    });
  });

  it("leaves a bare key on several sources unmeasured, and one source measured", async () => {
    const views = await progress(A, brand);
    expect(views.get(ids.bare)).toEqual({
      kind: "unmeasured",
      reason: "source_required",
      sources: ["google-ads", "meta-ads"],
    });
    // Revenue reads Shopify alone: the number is the same, so it's measured as before.
    expect(views.get(ids.one)).toMatchObject({ kind: "measured" });
  });

  it("is as before with the flag off: bare keys measured, sourced ones unanswerable", async () => {
    const views = await progress(A, brand, false);
    expect(views.get(ids.bare)).toMatchObject({ kind: "measured", actual: "230" });
    expect(views.get(ids.sourced)).toEqual({ kind: "unmeasured", reason: "unanswerable" });
    expect(views.get(ids.blend)).toEqual({ kind: "unmeasured", reason: "unanswerable" });
  });

  it("names a blend target by its label, with the blend mark", async () => {
    const names = await inWs(A, (tx) =>
      loadTargetNames(tx, brand, ["blend.total_ad_spend", "spend@meta-ads"]),
    );
    expect(names.get("blend.total_ad_spend")).toMatchObject({
      label: "Total ad spend",
      unit: "currency",
      blend: true,
    });
    expect(names.has("spend@meta-ads")).toBe(false);
  });

  it("gives sourced and blend targets to the query asking for them, shared ones only to a shared reader", async () => {
    const ask = (reader: "internal" | "shared") =>
      inWs(A, (tx) =>
        runQuery(
          tx,
          {
            brand_id: brand,
            metrics: ["spend@meta-ads", "blend.total_ad_spend"],
            from: "2026-11-01",
            to: "2026-11-30",
            granularity: "total",
            targets: true,
          },
          { now: NOW, reader, sourcedMetrics: true },
        ),
      );
    const internal = await ask("internal");
    expect(internal.targets?.map((t) => [t.metric, t.visibility]).sort()).toEqual([
      ["blend.total_ad_spend", "internal"],
      ["spend@meta-ads", "shared"],
    ]);
    const shared = await ask("shared");
    expect(shared.targets?.map((t) => t.metric)).toEqual(["spend@meta-ads"]);
  });

  it("reads each workspace's own blend, and never another workspace's targets or names", async () => {
    const views = await progress(B, brandB);
    expect([...views.values()]).toMatchObject([
      { kind: "measured", actual: "9", parts: [{ key: "spend@meta-ads", value: "9" }] },
    ]);
    // Workspace A's brand, asked from workspace B: row level security leaves nothing.
    expect((await progress(B, brand)).size).toBe(0);
    expect((await inWs(B, (tx) => loadTargetNames(tx, brand, ["blend.total_ad_spend"]))).size).toBe(
      0,
    );
  });

  it("measures a target on a custom metric (ADR 0044), paced only when it adds up, each workspace its own", async () => {
    vi.stubEnv("BACKCAST_CUSTOM_METRICS", "on");
    try {
      const metric = (key: string) => ({ kind: "metric" as const, key });
      const made: Record<string, string> = {};
      for (const [ws, b, factor] of [
        [A, brand, 2],
        [B, brandB, 3],
      ] as const) {
        await inWs(ws, async (tx) => {
          const save = (key: string, unit: "currency" | "ratio", definition: object) =>
            createCustomMetric(
              tx,
              {
                workspaceId: ws,
                brandId: b,
                userId: user,
                metric: {
                  key,
                  label: key.replaceAll("_", " "),
                  unit,
                  direction: "neutral",
                  definition: definition as never,
                },
              },
              checkCustomMetric,
            );
          await save("meta_scaled", "currency", {
            kind: "calculated",
            op: "multiply",
            left: metric("spend@meta-ads"),
            right: { kind: "number", value: factor },
          });
          await save("meta_cpc", "ratio", {
            kind: "calculated",
            op: "divide",
            left: metric("spend@meta-ads"),
            right: metric("clicks@meta-ads"),
          });
          const engagement = ws === A ? ids.engagement : ids.engagementB;
          for (const key of ["metric.meta_scaled@meta-ads", "metric.meta_cpc@meta-ads"]) {
            made[`${ws}${key}`] = await createTarget(tx, {
              workspaceId: ws,
              brandId: b,
              engagementId: engagement,
              metricKey: key,
              rule: "stay_below",
              period: "month",
              value: "200",
              validFrom: "2026-11-01",
            });
          }
        });
      }
      const views = await progress(A, brand);
      // Meta's 80 of spend, doubled: it adds up over days, so it's paced.
      expect(views.get(made[`${A}metric.meta_scaled@meta-ads`] ?? "")).toMatchObject({
        kind: "measured",
        actual: "160",
        cumulative: true,
        progress: { status: "met" },
      });
      // 80 over 20 clicks is a rate: measured, never paced.
      expect(views.get(made[`${A}metric.meta_cpc@meta-ads`] ?? "")).toMatchObject({
        kind: "measured",
        actual: "4",
        cumulative: false,
      });
      // Named by its label, with its source.
      const names = await inWs(A, (tx) =>
        loadTargetNames(tx, brand, ["metric.meta_scaled@meta-ads"]),
      );
      expect(names.get("metric.meta_scaled@meta-ads")).toMatchObject({
        label: "meta scaled · Meta Ads",
        source: "Meta Ads",
        unit: "currency",
      });
      // Workspace B's metric of the same key triples its own 9.
      const own = await progress(B, brandB);
      expect(own.get(made[`${B}metric.meta_scaled@meta-ads`] ?? "")).toMatchObject({
        kind: "measured",
        actual: "27",
      });
      expect(
        (await inWs(B, (tx) => loadTargetNames(tx, brand, ["metric.meta_scaled@meta-ads"]))).size,
      ).toBe(0);
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
