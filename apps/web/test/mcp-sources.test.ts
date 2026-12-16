// MCP's read tools with metrics by source on (ADR 0042, step 8), against a real database:
// list_metrics gives each metric the sources the brand has for it, the brand's sources and its
// blends with their parts; target_pacing names each target's source, gives a blend's target its
// blend and each part's value, and says in words why a target on several sources added together
// isn't judged. With the flag off, both answer as before. Every read stays in its own workspace.
import { randomUUID } from "node:crypto";
import { ListDimensionsOutput, ListMetricsOutput, TargetPacingOutput } from "@backcast/core";
import {
  adCampaignDaily,
  brands,
  connect,
  connectionFieldPicks,
  connections,
  createBlend,
  createCustomMetric,
  memberships,
  setBlendArchived,
  users,
  workspaces,
  type Connection,
  type ScopedTx,
} from "@backcast/db";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import { createEngagement, createTarget } from "@backcast/goals";
import { checkBlend, checkCustomMetric } from "@backcast/semantic";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  listDimensionsTool,
  listMetricsTool,
  targetPacingTool,
  type ToolReader,
} from "../lib/mcp/tools.ts";

const A = randomUUID();
const B = randomUUID();
const user = randomUUID();
const brand = randomUUID();
const brandB = randomUUID();
const google = randomUUID();
const meta = randomUUID();
const shop = randomUUID();
const sheet = randomUUID();
const metaB = randomUUID();
const run = randomUUID();
// Today is December 15th: November is over and judged whole.
const NOW = new Date("2026-12-15T17:00:00Z");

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

const totalAdSpend = {
  key: "total_ad_spend",
  label: "Total ad spend",
  direction: "neutral" as const,
  definition: { kind: "sum" as const, parts: ["spend@google-ads", "spend@meta-ads"] },
};

describe.runIf(adminUrl)("MCP tools by source", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let c: Connection;
  const inWs = <T>(ws: string, fn: (tx: ScopedTx) => Promise<T>) => c.tenant.withWorkspace(ws, fn);
  const reader = (ws: string, targets: "internal" | "shared" = "internal"): ToolReader => ({
    workspaceId: ws,
    brandId: null,
    targets,
  });
  const deps = (sourced: boolean) => ({ db: c, now: () => NOW, sourced });
  const ids = { sourced: "", blend: "", bare: "" };

  beforeAll(async () => {
    db = await migratedDatabase("backcast_web_mcp_sources");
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
          [google, "google-ads", "Google account"],
          [meta, "meta-ads", "Meta account"],
          [shop, "shopify", "Store"],
          [sheet, "sheets", "Offline leads sheet"],
        ],
      ],
      [B, brandB, [[metaB, "meta-ads", "Meta B"]]],
    ] as const) {
      await inWs(ws, async (tx) => {
        await tx
          .insert(workspaces)
          .values({ id: ws, name: ws.slice(0, 8), slug: `m${ws.slice(0, 8)}` });
        await tx.insert(memberships).values({ workspaceId: ws, userId: user, role: "owner" });
        await tx.insert(brands).values({
          workspaceId: ws,
          id: b,
          name: "brand",
          reportingTimeZone: "UTC",
          reportingCurrency: "USD",
        });
        await tx.insert(connections).values(
          accounts.map(([id, provider, name]) => ({
            workspaceId: ws,
            id,
            brandId: b,
            provider,
            externalAccountId: id,
            name,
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

    await inWs(A, async (tx) => {
      await createBlend(
        tx,
        { workspaceId: A, brandId: brand, userId: user, blend: totalAdSpend },
        checkBlend,
      );
      // Archived: it still answers, but isn't offered.
      const old = await createBlend(
        tx,
        {
          workspaceId: A,
          brandId: brand,
          userId: user,
          blend: { ...totalAdSpend, key: "old_spend", label: "Old spend" },
        },
        checkBlend,
      );
      await setBlendArchived(tx, old, user, true);
      const engagement = await createEngagement(tx, {
        workspaceId: A,
        brandId: brand,
        name: "Autumn",
        startsOn: "2026-11-01",
        endsOn: "2026-11-30",
      });
      const target = {
        workspaceId: A,
        brandId: brand,
        engagementId: engagement,
        rule: "stay_below" as const,
        period: "month" as const,
        validFrom: "2026-11-01",
      };
      ids.sourced = await createTarget(tx, {
        ...target,
        metricKey: "spend@meta-ads",
        value: "100",
        visibility: "shared",
        createdBy: user,
      });
      ids.blend = await createTarget(tx, {
        ...target,
        metricKey: "blend.total_ad_spend",
        value: "250",
      });
      ids.bare = await createTarget(tx, { ...target, metricKey: "spend", value: "250" });
    });
    // Workspace B's blend of the same key adds only its Meta spend.
    await inWs(B, async (tx) => {
      await createBlend(
        tx,
        {
          workspaceId: B,
          brandId: brandB,
          userId: user,
          blend: { ...totalAdSpend, definition: { kind: "sum", parts: ["spend@meta-ads"] } },
        },
        checkBlend,
      );
    });
  }, 120_000);

  afterAll(async () => {
    await c?.close();
    await db?.drop();
  });

  describe("list_metrics", () => {
    it("lists each metric with the brand's sources for it, its sources, and its blends with their parts", async () => {
      const out = await listMetricsTool(deps(true), reader(A), { brand_id: brand });
      if (!out.ok) throw new Error(out.error.error.message);
      const result = ListMetricsOutput.parse(out.result);
      const sources = (key: string) => result.metrics.find((m) => m.key === key)?.sources;
      expect(sources("spend")).toEqual(["google-ads", "meta-ads"]);
      // Shopify's whole store, and each ad platform's own chosen purchases.
      expect(sources("revenue")).toEqual(["google-ads", "meta-ads", "shopify"]);
      // No Google Analytics 4 connection: no source of sessions.
      expect(sources("sessions")).toEqual([]);
      // Ad spend over Google Analytics' leads: no one source answers it, only a blend.
      expect(sources("cost_per_lead")).toEqual([]);
      expect(result.sources).toEqual([
        {
          key: "google-ads",
          name: "Google Ads",
          connections: [{ id: google, name: "Google account" }],
        },
        { key: "meta-ads", name: "Meta Ads", connections: [{ id: meta, name: "Meta account" }] },
        // A sheet is a source of its own, by its connection.
        {
          key: sheet,
          name: "Offline leads sheet",
          connections: [{ id: sheet, name: "Offline leads sheet" }],
        },
        { key: "shopify", name: "Shopify", connections: [{ id: shop, name: "Store" }] },
      ]);
      expect(result.blends).toEqual([
        {
          key: "blend.total_ad_spend",
          label: "Total ad spend",
          direction: "neutral",
          definition: totalAdSpend.definition,
          template_key: null,
          parts: [
            { key: "spend@google-ads", side: "parts", label: "Spend · Google Ads" },
            { key: "spend@meta-ads", side: "parts", label: "Spend · Meta Ads" },
          ],
        },
      ]);
    });

    it("is as before with the flag off: no sources or blends", async () => {
      const out = await listMetricsTool(deps(false), reader(A), { brand_id: brand });
      if (!out.ok) throw new Error(out.error.error.message);
      expect(out.result.sources).toBeUndefined();
      expect(out.result.blends).toBeUndefined();
      expect(out.result.metrics.find((m) => m.key === "spend")?.sources).toBeUndefined();
    });

    it("lists each workspace's own blends, and never another workspace's brand", async () => {
      const own = await listMetricsTool(deps(true), reader(B), { brand_id: brandB });
      if (!own.ok) throw new Error(own.error.error.message);
      expect(own.result.blends?.map((b) => b.parts.map((p) => p.key))).toEqual([
        ["spend@meta-ads"],
      ]);
      expect(own.result.sources?.map((s) => s.key)).toEqual(["meta-ads"]);
      // Workspace A's brand, read from workspace B: row level security finds no brand.
      const other = await listMetricsTool(deps(true), reader(B), { brand_id: brand });
      expect(other).toMatchObject({ ok: false, error: { error: { code: "not_found" } } });
    });

    it("lists the brand's custom metrics with their flag (ADR 0044), each workspace its own", async () => {
      const definition = {
        kind: "calculated" as const,
        op: "multiply" as const,
        left: { kind: "metric" as const, key: "spend@meta-ads" },
        right: { kind: "number" as const, value: 2 },
      };
      await inWs(A, (tx) =>
        createCustomMetric(
          tx,
          {
            workspaceId: A,
            brandId: brand,
            userId: user,
            metric: {
              key: "meta_doubled",
              label: "Meta doubled",
              unit: "currency",
              direction: "neutral",
              definition,
            },
          },
          checkCustomMetric,
        ),
      );
      vi.stubEnv("BACKCAST_CUSTOM_METRICS", "off");
      const before = await listMetricsTool(deps(true), reader(A), { brand_id: brand });
      if (!before.ok) throw new Error(before.error.error.message);
      expect(before.result.team_metrics).toBeUndefined();
      vi.stubEnv("BACKCAST_CUSTOM_METRICS", "on");
      try {
        const out = await listMetricsTool(deps(true), reader(A), { brand_id: brand });
        if (!out.ok) throw new Error(out.error.error.message);
        expect(ListMetricsOutput.parse(out.result).team_metrics).toEqual([
          {
            key: "metric.meta_doubled@meta-ads",
            label: "Meta doubled",
            unit: "currency",
            direction: "neutral",
            source: "meta-ads",
            definition,
          },
        ]);
        const own = await listMetricsTool(deps(true), reader(B), { brand_id: brandB });
        if (!own.ok) throw new Error(own.error.error.message);
        expect(own.result.team_metrics).toEqual([]);
      } finally {
        vi.unstubAllEnvs();
      }
    });

    it("lists a source's picked fields with their flag (ADR 0044), each workspace its own", async () => {
      const pick = (ws: string, connectionId: string, field: Record<string, string>) => ({
        workspaceId: ws,
        connectionId,
        pickKey: field.id as string,
        fields: [field] as never,
        key: field.key as string,
        familyMetrics: {},
        status: "live" as const,
      });
      await inWs(A, (tx) =>
        tx.insert(connectionFieldPicks).values([
          pick(A, google, {
            id: "metrics.all_conversions_value",
            kind: "metric",
            family: "campaign",
            label: "All conv. value",
            type: "amount",
            aggregation: "sum",
            key: "field.all_conversions_value@google-ads",
          }),
          pick(A, google, {
            id: "segments.ad_network_type",
            kind: "dimension",
            family: "campaign",
            label: "Ad network type",
            key: "google_ads.segments.ad_network_type",
          }),
        ]),
      );
      await inWs(B, (tx) =>
        tx.insert(connectionFieldPicks).values([
          pick(B, metaB, {
            id: "publisher_platform",
            kind: "dimension",
            family: "ad",
            label: "Their platform",
            key: "meta_ads.publisher_platform",
          }),
        ]),
      );
      vi.stubEnv("BACKCAST_SOURCE_FIELDS", "off");
      const off = await listMetricsTool(deps(true), reader(A), { brand_id: brand });
      if (!off.ok) throw new Error(off.error.error.message);
      expect(off.result.picked_fields).toBeUndefined();
      const offDims = await listDimensionsTool(deps(true), reader(A), { brand_id: brand });
      if (!offDims.ok) throw new Error(offDims.error.error.message);
      expect(offDims.result.dimensions.some((d) => d.kind === "picked")).toBe(false);
      vi.stubEnv("BACKCAST_SOURCE_FIELDS", "on");
      try {
        const out = await listMetricsTool(deps(true), reader(A), { brand_id: brand });
        if (!out.ok) throw new Error(out.error.error.message);
        expect(ListMetricsOutput.parse(out.result).picked_fields).toEqual([
          {
            key: "field.all_conversions_value@google-ads",
            label: "All conv. value",
            unit: "currency",
            aggregation: "sum",
            source: "google-ads",
            field: "metrics.all_conversions_value",
          },
        ]);
        const dims = await listDimensionsTool(deps(true), reader(A), { brand_id: brand });
        if (!dims.ok) throw new Error(dims.error.error.message);
        expect(
          ListDimensionsOutput.parse(dims.result).dimensions.filter((d) => d.kind === "picked"),
        ).toEqual([
          {
            key: "google_ads.segments.ad_network_type",
            label: "Ad network type",
            source: "brand",
            kind: "picked",
            picked: { source: "google-ads" },
          },
        ]);
        // Another workspace's brand is never found; its own picks are its own.
        const theirs = await listDimensionsTool(deps(true), reader(A), { brand_id: brandB });
        expect(theirs.ok).toBe(false);
        const own = await listDimensionsTool(deps(true), reader(B), { brand_id: brandB });
        if (!own.ok) throw new Error(own.error.error.message);
        expect(own.result.dimensions.filter((d) => d.kind === "picked").map((d) => d.key)).toEqual([
          "meta_ads.publisher_platform",
        ]);
        const ownMetrics = await listMetricsTool(deps(true), reader(B), { brand_id: brandB });
        if (!ownMetrics.ok) throw new Error(ownMetrics.error.error.message);
        expect(ownMetrics.result.picked_fields).toEqual([]);
      } finally {
        vi.unstubAllEnvs();
      }
    });
  });

  describe("target_pacing", () => {
    it("names each target's source, gives a blend's its parts, and says why a bare one isn't judged", async () => {
      const out = await targetPacingTool(deps(true), reader(A), { brand_id: brand });
      if (!out.ok) throw new Error(out.error.error.message);
      const result = TargetPacingOutput.parse(out.result);
      const target = (id: string) => result.targets.find((t) => t.id === id);
      expect(target(ids.sourced)).toMatchObject({
        metric: "spend@meta-ads",
        label: "Spend · Meta Ads",
        pacing: { measured: true, actual: "80" },
      });
      expect(target(ids.sourced)?.blend).toBeUndefined();
      expect(target(ids.blend)).toMatchObject({
        metric: "blend.total_ad_spend",
        label: "Total ad spend",
        blend: {
          key: "blend.total_ad_spend",
          parts: [
            { key: "spend@google-ads", label: "Spend · Google Ads" },
            { key: "spend@meta-ads", label: "Spend · Meta Ads" },
          ],
        },
        pacing: {
          measured: true,
          actual: "230",
          parts: [
            { key: "spend@google-ads", value: "150" },
            { key: "spend@meta-ads", value: "80" },
          ],
        },
      });
      expect(target(ids.bare)).toMatchObject({
        metric: "spend",
        label: "Spend",
        pacing: {
          measured: false,
          reason: "source_required",
          sources: ["google-ads", "meta-ads"],
          message: expect.stringMatching(/^This read Google Ads and Meta Ads added together\./),
        },
      });
    });

    it("is as before with the flag off: no labels, blends or parts", async () => {
      const out = await targetPacingTool(deps(false), reader(A), { brand_id: brand });
      if (!out.ok) throw new Error(out.error.error.message);
      for (const t of out.result.targets) {
        expect(t.label).toBeUndefined();
        expect(t.blend).toBeUndefined();
        expect(t.pacing.measured && t.pacing.parts).toBeFalsy();
      }
    });

    it("gives a shared reader only shared targets, and another workspace nothing", async () => {
      const shared = await targetPacingTool(deps(true), reader(A, "shared"), { brand_id: brand });
      if (!shared.ok) throw new Error(shared.error.error.message);
      expect(shared.result.targets.map((t) => t.metric)).toEqual(["spend@meta-ads"]);
      const other = await targetPacingTool(deps(true), reader(B), { brand_id: brand });
      expect(other).toMatchObject({ ok: false, error: { error: { code: "not_found" } } });
    });
  });
});
