// Reports reading sources and blends against a real database (ADR 0042): what the builder offers a
// brand, by source then its blends, and a report module's answers with each blend's parts, all
// under RLS so nothing of another workspace's shows.
import { randomUUID } from "node:crypto";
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
import { checkDefinition, readDefinition, starterControls } from "@backcast/reporting";
import { checkBlend, checkCustomMetric } from "@backcast/semantic";
import pg from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { BARE_GROUP, CUSTOM_METRICS_GROUP, reportMetricOptions } from "../lib/report-metrics.ts";
import { runReportTab } from "../lib/report-run.ts";
import { canShare, fileLabel, metricInfo, metricNames } from "../lib/report-view.ts";

const A = randomUUID();
const B = randomUUID();
const brandA = randomUUID();
const brandB = randomUUID();
const userA = randomUUID();
const userB = randomUUID();
const now = new Date("2026-04-10T12:00:00Z");

describe.runIf(adminUrl)("reports with sources and blends", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let conn: Connection;
  const inA = <T>(fn: (tx: ScopedTx) => Promise<T>) => conn.tenant.withWorkspace(A, fn);
  const inB = <T>(fn: (tx: ScopedTx) => Promise<T>) => conn.tenant.withWorkspace(B, fn);
  const flag = process.env.BACKCAST_SOURCED_METRICS;
  const customFlag = process.env.BACKCAST_CUSTOM_METRICS;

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
        await createBlend(
          tx,
          {
            workspaceId: ws,
            brandId: brand,
            userId: user,
            blend: {
              key: ws === A ? "total_ad_spend" : "b_only",
              label: ws === A ? "Total ad spend" : "Bravo's blend",
              direction: "neutral",
              definition: {
                kind: "sum",
                parts: ws === A ? ["spend@google-ads", "spend@meta-ads"] : ["spend@meta-ads"],
              },
            },
          },
          checkBlend,
        );
      });
    }
  }, 120_000);

  afterEach(() => {
    if (flag === undefined) delete process.env.BACKCAST_SOURCED_METRICS;
    else process.env.BACKCAST_SOURCED_METRICS = flag;
    if (customFlag === undefined) delete process.env.BACKCAST_CUSTOM_METRICS;
    else process.env.BACKCAST_CUSTOM_METRICS = customFlag;
  });

  afterAll(async () => {
    await conn?.close();
    await db?.drop();
  });

  it("offers bare catalog keys with the flag off, as before", async () => {
    const options = await inA((tx) => reportMetricOptions(tx, brandA, { sourced: false }));
    expect(options.find((o) => o.key === "spend")).toMatchObject({ label: "Spend" });
    expect(options.some((o) => o.key.includes("@") || o.key.startsWith("blend."))).toBe(false);
  });

  it("offers each metric by its source, then the brand's blends, bare keys only last", async () => {
    const options = await inA((tx) => reportMetricOptions(tx, brandA, { sourced: true }));
    const named = (o: { key: string }) => o.key.includes("@") || o.key.startsWith("blend.");
    // Bare keys still answer until the switch, so they're listed, last and under their own name.
    expect(options.filter((o) => !named(o)).every((o) => o.group === BARE_GROUP)).toBe(true);
    expect(options.find((o) => o.key === "spend@meta-ads")).toMatchObject({
      label: "Spend · Meta Ads",
      group: "Meta Ads",
      unit: "currency",
    });
    // Sources in name order, each in one run, then the blends last.
    const groups = options.map((o) => o.group);
    expect([...new Set(groups)]).toEqual(["Google Ads", "Meta Ads", "Blends", BARE_GROUP]);
    expect(options.filter((o) => o.group === "Blends")).toMatchObject([
      {
        key: "blend.total_ad_spend",
        label: "Total ad spend",
        unit: "currency",
        blend: true,
      },
    ]);
  });

  it("offers nothing of another workspace's, even asked for its brand", async () => {
    const options = await inA((tx) => reportMetricOptions(tx, brandB, { sourced: true }));
    expect(options.filter((o) => o.group !== BARE_GROUP)).toEqual([]);
    const own = await inB((tx) => reportMetricOptions(tx, brandB, { sourced: true }));
    expect(own.map((o) => o.key)).toContain("blend.b_only");
    expect(own.map((o) => o.key)).not.toContain("spend@google-ads");
    expect(own.map((o) => o.key)).not.toContain("blend.total_ad_spend");
  });

  it("answers a module of sources and a blend, with the blend's parts and names", async () => {
    process.env.BACKCAST_SOURCED_METRICS = "on";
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
              metrics: ["blend.total_ad_spend", "spend@google-ads", "spend@meta-ads"],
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
      "blend.total_ad_spend": "140.75",
      "spend@google-ads": "100.5",
      "spend@meta-ads": "40.25",
    });
    expect(answer.rows[0]?.parts).toEqual({
      "blend.total_ad_spend": { "spend@google-ads": "100.5", "spend@meta-ads": "40.25" },
    });
    expect(metricInfo("blend.total_ad_spend", undefined, metricNames([answer]))).toMatchObject({
      label: "Total ad spend",
      blend: true,
    });
    // Workspace B has no blend of that key: its module says so, and reads none of A's.
    const [other] = (await inB(run(brandB))).modules;
    if (other?.kind !== "ready") throw new Error("not run");
    expect(other.answers.main).toMatchObject({ ok: false });
  });

  it("offers and answers a team's custom metrics (ADR 0044), with their flag, each workspace its own", async () => {
    process.env.BACKCAST_SOURCED_METRICS = "on";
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
    // Off, the pickers don't offer them.
    process.env.BACKCAST_CUSTOM_METRICS = "off";
    expect((await inA((tx) => reportMetricOptions(tx, brandA))).map((o) => o.key)).not.toContain(
      key,
    );
    process.env.BACKCAST_CUSTOM_METRICS = "on";
    const options = await inA((tx) => reportMetricOptions(tx, brandA));
    expect(options.filter((o) => o.group === CUSTOM_METRICS_GROUP)).toEqual([
      {
        key,
        label: "Meta spend scaled · Meta Ads",
        custom: false,
        unit: "currency",
        group: CUSTOM_METRICS_GROUP,
      },
    ]);
    // Custom metrics sit after the sources and before the blends.
    expect([...new Set(options.map((o) => o.group))]).toEqual([
      "Google Ads",
      "Meta Ads",
      CUSTOM_METRICS_GROUP,
      "Blends",
      BARE_GROUP,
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
