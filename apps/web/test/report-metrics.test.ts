// Reports reading sources and custom metrics against a real database (ADR 0042, 0045): what the
// builder offers a brand, by source then its custom metrics, and a report module's answers with a
// custom metric across sources, all under RLS so nothing of another workspace's shows.
import { randomUUID } from "node:crypto";
import {
  adCampaignDaily,
  brands,
  connect,
  connections,
  createCustomMetric,
  memberships,
  users,
  workspaces,
  type Connection,
  type ScopedTx,
} from "@backcast/db";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import { checkDefinition, readDefinition, starterControls } from "@backcast/reporting";
import { checkCustomMetric } from "@backcast/semantic";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CUSTOM_GROUP } from "../lib/metric-builder.ts";
import { loadCustomMetrics } from "../lib/metric-builder-data.ts";
import { CUSTOM_METRICS_GROUP, reportMetricOptions } from "../lib/report-metrics.ts";
import { runReportTab } from "../lib/report-run.ts";
import { canShare, fileLabel, metricInfo, metricNames } from "../lib/report-view.ts";

const A = randomUUID();
const B = randomUUID();
const brandA = randomUUID();
const brandB = randomUUID();
const userA = randomUUID();
const userB = randomUUID();
const now = new Date("2026-04-10T12:00:00Z");

describe.runIf(adminUrl)("reports with sources and custom metrics", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let conn: Connection;
  const inA = <T>(fn: (tx: ScopedTx) => Promise<T>) => conn.tenant.withWorkspace(A, fn);
  const inB = <T>(fn: (tx: ScopedTx) => Promise<T>) => conn.tenant.withWorkspace(B, fn);

  beforeAll(async () => {
    db = await migratedDatabase("backcast_web_report_metrics");
    conn = connect(db.appUrl, { max: 2 });
    const admin = new pg.Client({ connectionString: db.url });
    await admin.connect();
    await admin.query(
      "select ensure_month_partitions('wh.ad_campaign_daily'::regclass, '2026-03-01', '2026-03-31')",
    );
    await admin.end();
    for (const [ws, brand, user] of [
      [A, brandA, userA],
      [B, brandB, userB],
    ] as const) {
      await conn.tenant.withUser(user, (tx) =>
        tx.insert(users).values({ id: user, email: `${user}@example.com` }),
      );
      await conn.tenant.withWorkspace(ws, async (tx) => {
        await tx.insert(workspaces).values({ id: ws, name: ws, slug: ws });
        await tx.insert(memberships).values({ workspaceId: ws, userId: user, role: "owner" });
        await tx.insert(brands).values({
          workspaceId: ws,
          id: brand,
          name: "brand",
          reportingTimeZone: "UTC",
          reportingCurrency: "USD",
        });
        // Workspace B has Meta only, so none of its sources may show up for A, nor A's for B.
        const providers =
          ws === A ? (["google-ads", "meta-ads"] as const) : (["meta-ads"] as const);
        for (const provider of providers) {
          const id = randomUUID();
          await tx.insert(connections).values({
            workspaceId: ws,
            id,
            brandId: brand,
            provider,
            externalAccountId: provider,
            name: provider,
          });
          await tx.insert(adCampaignDaily).values({
            workspaceId: ws,
            connectionId: id,
            date: "2026-03-10",
            campaignId: "c1",
            sourceTz: "UTC",
            currency: "USD",
            impressions: 1000,
            clicks: 10,
            spend: provider === "google-ads" ? "100.50" : ws === A ? "40.25" : "999",
            runId: randomUUID(),
          });
        }
        await createCustomMetric(
          tx,
          {
            workspaceId: ws,
            brandId: brand,
            userId: user,
            metric: {
              key: ws === A ? "total_ad_spend" : "b_only",
              label: ws === A ? "Total ad spend" : "Bravo's metric",
              unit: "currency",
              direction: "neutral",
              definition: {
                kind: "calculated",
                op: ws === A ? "add" : "multiply",
                left: { kind: "metric", key: ws === A ? "spend@google-ads" : "spend@meta-ads" },
                right:
                  ws === A
                    ? { kind: "metric", key: "spend@meta-ads" }
                    : { kind: "number", value: 1 },
              },
            },
          },
          checkCustomMetric,
        );
      });
    }
  }, 120_000);

  afterAll(async () => {
    await conn?.close();
    await db?.drop();
  });

  it("offers the metric builder each metric once, the brand's own last", async () => {
    const { options } = await inA((tx) =>
      loadCustomMetrics(
        tx,
        brandA,
        { from: "2026-03-01", to: "2026-03-31" },
        { now, formatTime: (at) => at.toISOString(), fields: new Map() },
      ),
    );
    const keys = options.map((o) => o.key);
    expect(keys.filter((k, i) => keys.indexOf(k) !== i)).toEqual([]);
    expect(options.filter((o) => o.group === CUSTOM_GROUP).length).toBeGreaterThan(0);
    expect(options.at(-1)?.group).toBe(CUSTOM_GROUP);
  });

  it("offers each metric by its source, then the brand's custom metrics, and never a bare key", async () => {
    const options = await inA((tx) => reportMetricOptions(tx, brandA));
    const named = (o: { key: string }) => o.key.includes("@") || o.key.startsWith("metric.");
    expect(options.every(named)).toBe(true);
    expect(options.find((o) => o.key === "spend@meta-ads")).toMatchObject({
      label: "Spend · Meta Ads",
      group: "Meta Ads",
      unit: "currency",
    });
    // Sources in name order, each in one run, then the custom metrics last.
    const groups = options.map((o) => o.group);
    expect([...new Set(groups)]).toEqual(["Google Ads", "Meta Ads", CUSTOM_METRICS_GROUP]);
    expect(options.filter((o) => o.group === CUSTOM_METRICS_GROUP)).toEqual([
      {
        key: "metric.total_ad_spend",
        label: "Total ad spend",
        custom: false,
        unit: "currency",
        group: CUSTOM_METRICS_GROUP,
      },
    ]);
  });

  it("offers nothing of another workspace's, even asked for its brand", async () => {
    const options = await inA((tx) => reportMetricOptions(tx, brandB));
    expect(options).toEqual([]);
    const own = await inB((tx) => reportMetricOptions(tx, brandB));
    expect(own.map((o) => o.key)).toContain("metric.b_only@meta-ads");
    expect(own.map((o) => o.key)).not.toContain("spend@google-ads");
    expect(own.map((o) => o.key)).not.toContain("metric.total_ad_spend");
  });

  it("answers a module of sources and a custom metric across them, by its name", async () => {
    const read = readDefinition({
      version: 1,
      controls: starterControls(),
      tabs: [
        {
          id: "paid",
          name: "Paid",
          modules: [
            {
              id: "numbers",
              type: "kpis",
              metrics: ["metric.total_ad_spend", "spend@google-ads", "spend@meta-ads"],
            },
          ],
        },
      ],
    });
    if (!read.ok) throw new Error(read.problems.join(" "));
    const run = (brandId: string) => (tx: ScopedTx) =>
      runReportTab(tx, {
        brandId,
        definition: read.definition,
        tabId: undefined,
        values: {},
        today: "2026-04-10",
        now,
        reader: "shared",
      });
    const [module] = (await inA(run(brandA))).modules;
    if (module?.kind !== "ready" || !module.answers.main?.ok) throw new Error("no answer");
    const answer = module.answers.main.response;
    expect(answer.rows[0]?.values).toEqual({
      "metric.total_ad_spend": "140.75",
      "spend@google-ads": "100.5",
      "spend@meta-ads": "40.25",
    });
    expect(answer.rows[0]).not.toHaveProperty("parts");
    expect(metricInfo("metric.total_ad_spend", undefined, metricNames([answer]))).toEqual({
      key: "metric.total_ad_spend",
      label: "Total ad spend",
      name: "Total ad spend",
      unit: "currency",
      direction: "neutral",
    });
    // Workspace B has no custom metric of that key: its module says so, and reads none of A's.
    const [other] = (await inB(run(brandB))).modules;
    if (other?.kind !== "ready") throw new Error("not run");
    expect(other.answers.main).toMatchObject({ ok: false });
  });

  it("offers and answers a team's custom metrics (ADR 0044), with their flag, each workspace its own", async () => {
    for (const [ws, brand, user, factor] of [
      [A, brandA, userA, 2],
      [B, brandB, userB, 3],
    ] as const) {
      await conn.tenant.withWorkspace(ws, (tx) =>
        createCustomMetric(
          tx,
          {
            workspaceId: ws,
            brandId: brand,
            userId: user,
            metric: {
              key: "meta_spend_scaled",
              label: "Meta spend scaled",
              unit: "currency",
              direction: "neutral",
              definition: {
                kind: "calculated",
                op: "multiply",
                left: { kind: "metric", key: "spend@meta-ads" },
                right: { kind: "number", value: factor },
              },
            },
          },
          checkCustomMetric,
        ),
      );
    }
    const key = "metric.meta_spend_scaled@meta-ads";
    const options = await inA((tx) => reportMetricOptions(tx, brandA));
    expect(options.filter((o) => o.group === CUSTOM_METRICS_GROUP)).toContainEqual({
      key,
      label: "Meta spend scaled · Meta Ads",
      custom: false,
      unit: "currency",
      group: CUSTOM_METRICS_GROUP,
    });
    // Custom metrics sit after the sources.
    expect([...new Set(options.map((o) => o.group))]).toEqual([
      "Google Ads",
      "Meta Ads",
      CUSTOM_METRICS_GROUP,
    ]);

    const read = readDefinition({
      version: 1,
      controls: starterControls(),
      tabs: [
        {
          id: "paid",
          name: "Paid",
          modules: [{ id: "numbers", type: "kpis", metrics: [key, "spend@meta-ads"] }],
        },
      ],
    });
    if (!read.ok) throw new Error(read.problems.join(" "));
    // A module never mixes a custom metric with a bare key: one query reads them all.
    expect(
      checkDefinition({
        version: 1,
        controls: starterControls(),
        tabs: [
          { id: "t", name: "T", modules: [{ id: "n", type: "kpis", metrics: [key, "spend"] }] },
        ],
      }).ok,
    ).toBe(false);
    const run = (brandId: string) => (tx: ScopedTx) =>
      runReportTab(tx, {
        brandId,
        definition: read.definition,
        tabId: undefined,
        values: {},
        today: "2026-04-10",
        now,
        reader: "shared",
      });
    for (const [inWs, brand, value] of [
      [inA, brandA, "80.5"],
      [inB, brandB, "2997"],
    ] as const) {
      const [module] = (await inWs(run(brand))).modules;
      if (module?.kind !== "ready" || !module.answers.main?.ok) throw new Error("no answer");
      const answer = module.answers.main.response;
      expect(answer.rows[0]?.values[key]).toBe(value);
      const info = metricInfo(key, undefined, metricNames([answer]));
      expect(info).toMatchObject({
        label: "Meta spend scaled · Meta Ads",
        name: "Meta spend scaled",
        source: "Meta Ads",
        unit: "currency",
        direction: "neutral",
      });
      expect(fileLabel(info)).toBe("Meta spend scaled (Meta Ads)");
    }
    // A custom metric may be a rate, so it's never drawn as shares.
    expect(canShare(key)).toBe(false);
  });
});
