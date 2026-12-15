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
  memberships,
  users,
  workspaces,
  type Connection,
  type ScopedTx,
} from "@backcast/db";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import { readDefinition, starterControls } from "@backcast/reporting";
import { checkBlend } from "@backcast/semantic";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { reportMetricOptions } from "../lib/report-metrics.ts";
import { runReportTab } from "../lib/report-run.ts";
import { metricInfo, metricNames } from "../lib/report-view.ts";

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

  afterAll(async () => {
    await conn?.close();
    await db?.drop();
  });

  it("offers each metric by its source, then the brand's blends, and never a bare key", async () => {
    const options = await inA((tx) => reportMetricOptions(tx, brandA));
    const named = (o: { key: string }) => o.key.includes("@") || o.key.startsWith("blend.");
    expect(options.every(named)).toBe(true);
    expect(options.find((o) => o.key === "spend@meta-ads")).toMatchObject({
      label: "Spend · Meta Ads",
      group: "Meta Ads",
      unit: "currency",
    });
    // Sources in name order, each in one run, then the blends last.
    const groups = options.map((o) => o.group);
    expect([...new Set(groups)]).toEqual(["Google Ads", "Meta Ads", "Blends"]);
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
    const options = await inA((tx) => reportMetricOptions(tx, brandB));
    expect(options).toEqual([]);
    const own = await inB((tx) => reportMetricOptions(tx, brandB));
    expect(own.map((o) => o.key)).toContain("blend.b_only");
    expect(own.map((o) => o.key)).not.toContain("spend@google-ads");
    expect(own.map((o) => o.key)).not.toContain("blend.total_ad_spend");
  });

  it("answers a module of sources and a blend, with the blend's parts and names", async () => {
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
});
