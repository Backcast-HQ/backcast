// Targets on efforts, measured (ADR 0042, items 60 to 64): an effort's target and an engagement's
// counting only its efforts read the efforts' linked campaigns; one source reads as itself, a bare
// key across platforms is the efforts' blend with each platform's part; a store-wide metric is
// never measured for efforts; the form offers only what efforts can read. With metrics by source
// on and off. Another workspace's efforts are never read.
import { randomUUID } from "node:crypto";
import {
  adCampaignDaily,
  brands,
  connect,
  connections,
  effortLinks,
  efforts,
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
  type TargetSummary,
  type TargetVersion,
} from "@backcast/goals";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { EFFORTS_GROUP } from "../lib/effort-note.ts";
import { effortMetricChoices, loadTargetProgress } from "../lib/target-progress.ts";
import {
  describeProgress,
  effortKeyAllowed,
  isBlendTarget,
  newTargetForm,
} from "../lib/targets.ts";

const A = randomUUID();
const B = randomUUID();
const brand = randomUUID();
const brandB = randomUUID();
const google = randomUUID();
const meta = randomUUID();
const metaB = randomUUID();
const across = randomUUID();
const unlinked = randomUUID();
const effortB = randomUUID();
const run = randomUUID();
const now = new Date("2026-03-20T12:00:00Z");
const today = "2026-03-20";
const dates = { startsOn: "2026-03-01", endsOn: null };

const ad = (
  ws: string,
  connectionId: string,
  campaignId: string,
  spend: string,
  clicks: number,
) => ({
  workspaceId: ws,
  connectionId,
  date: "2026-03-02",
  campaignId,
  sourceTz: "UTC",
  currency: "USD",
  impressions: clicks * 10,
  clicks,
  spend,
  runId: run,
});

describe("effortKeyAllowed", () => {
  it("allows only what an effort's campaigns, sends and flows report", () => {
    for (const sourced of [true, false]) {
      expect(effortKeyAllowed("spend", sourced)).toBe(true);
      expect(effortKeyAllowed("delivered", sourced)).toBe(true);
      expect(effortKeyAllowed("gross_sales", sourced)).toBe(false);
      expect(effortKeyAllowed("sessions", sourced)).toBe(false);
      expect(effortKeyAllowed("blend.total_ad_spend", sourced)).toBe(false);
    }
    expect(effortKeyAllowed("spend@meta-ads", true)).toBe(true);
    expect(effortKeyAllowed("revenue@meta-ads", true)).toBe(true);
    expect(effortKeyAllowed("revenue@shopify", true)).toBe(false);
    expect(effortKeyAllowed("spend@meta-ads", false)).toBe(false);
    // A paired rate can't be added across platforms; on one source it's fine.
    expect(effortKeyAllowed("cost_per_video_view", true)).toBe(false);
    expect(effortKeyAllowed("cost_per_video_view@meta-ads", true)).toBe(true);
  });

  it("checks the form by what the target counts", () => {
    const form = {
      slug: "w",
      brandId: brand,
      rule: "reach",
      period: "month",
      value: "10",
      validFrom: today,
      visibility: "internal",
    };
    const onEffort = { ...form, effortId: across };
    const onEfforts = { ...form, engagementId: across, reads: "efforts" };
    expect(newTargetForm.safeParse({ ...onEffort, metricKey: "gross_sales" }).success).toBe(false);
    expect(newTargetForm.safeParse({ ...onEfforts, metricKey: "sessions" }).success).toBe(false);
    expect(newTargetForm.safeParse({ ...onEffort, metricKey: "clicks" }).success).toBe(true);
  });
});

describe.runIf(adminUrl)("targets on efforts, measured", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let c: Connection;
  const inWs = <T>(ws: string, fn: (tx: ScopedTx) => Promise<T>) => c.tenant.withWorkspace(ws, fn);
  const ids: Record<string, string> = {};

  /** Every target of the brand with how it's doing today. */
  const progress = (ws: string, b: string, sourced: boolean) =>
    inWs(ws, async (tx) => {
      const targets = await listTargets(tx, b, { reader: "internal", day: today });
      const history = new Map<string, TargetVersion[]>();
      for (const t of targets) {
        history.set(t.id, await listTargetVersions(tx, b, t.id, { reader: "internal" }));
      }
      const views = await loadTargetProgress(tx, b, targets, () => dates, history, {
        today,
        now,
        sourced,
      });
      return { views, targets: new Map<string, TargetSummary>(targets.map((t) => [t.id, t])) };
    });

  beforeAll(async () => {
    db = await migratedDatabase("backcast_web_effort_targets");
    c = connect(db.appUrl, { max: 2 });
    const admin = new pg.Client({ connectionString: db.url });
    await admin.connect();
    await admin.query(
      "select ensure_month_partitions('wh.ad_campaign_daily'::regclass, '2026-03-01', '2026-03-31')",
    );
    await admin.end();
    for (const [ws, b, ids_] of [
      [
        A,
        brand,
        [
          [google, "google-ads"],
          [meta, "meta-ads"],
        ],
      ],
      [B, brandB, [[metaB, "meta-ads"]]],
    ] as const) {
      await inWs(ws, async (tx) => {
        await tx
          .insert(workspaces)
          .values({ id: ws, name: ws.slice(0, 8), slug: `e${ws.slice(0, 8)}` });
        await tx.insert(brands).values({
          workspaceId: ws,
          id: b,
          name: "brand",
          reportingTimeZone: "UTC",
          reportingCurrency: "USD",
        });
        await tx.insert(connections).values(
          ids_.map(([id, provider]) => ({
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
    await inWs(A, async (tx) => {
      const engagement = await createEngagement(tx, {
        workspaceId: A,
        brandId: brand,
        name: "Spring",
        startsOn: "2026-03-01",
      });
      await tx.insert(efforts).values(
        [across, unlinked].map((id) => ({
          workspaceId: A,
          id,
          brandId: brand,
          engagementId: id === across ? engagement : null,
          name: "effort",
          channel: "paid_social" as const,
          origin: "manual" as const,
          startsOn: "2026-03-01",
        })),
      );
      await tx.insert(effortLinks).values(
        (
          [
            [google, "g1"],
            [meta, "m1"],
          ] as const
        ).map(([connectionId, externalId]) => ({
          workspaceId: A,
          brandId: brand,
          effortId: across,
          connectionId,
          objectType: "ad_campaign" as const,
          externalId,
        })),
      );
      await tx
        .insert(adCampaignDaily)
        .values([
          ad(A, google, "g1", "100", 50),
          ad(A, meta, "m1", "60", 30),
          ad(A, meta, "m2", "999", 999),
        ]);
      const target = (over: { metricKey: string; effortId?: string; engagementId?: string }) =>
        createTarget(tx, {
          workspaceId: A,
          brandId: brand,
          rule: "reach",
          period: "month",
          value: "320",
          validFrom: "2026-03-01",
          ...(over.engagementId ? {} : { effortId: over.effortId ?? across }),
          ...over,
        });
      ids.spend = await target({ metricKey: "spend" });
      ids.metaSpend = await target({ metricKey: "spend@meta-ads" });
      ids.sessions = await target({ metricKey: "sessions" });
      ids.unlinked = await target({ metricKey: "spend", effortId: unlinked });
      ids.engagementClicks = await createTarget(tx, {
        workspaceId: A,
        brandId: brand,
        engagementId: engagement,
        reads: "efforts",
        metricKey: "clicks",
        rule: "reach",
        period: "month",
        value: "160",
        validFrom: "2026-03-01",
      });
    });
    await inWs(B, async (tx) => {
      await tx.insert(efforts).values({
        workspaceId: B,
        id: effortB,
        brandId: brandB,
        name: "effort",
        channel: "paid_social",
        origin: "manual",
      });
      await tx.insert(effortLinks).values({
        workspaceId: B,
        brandId: brandB,
        effortId: effortB,
        connectionId: metaB,
        objectType: "ad_campaign",
        externalId: "m1",
      });
      await tx.insert(adCampaignDaily).values(ad(B, metaB, "m1", "7", 1));
      ids.b = await createTarget(tx, {
        workspaceId: B,
        brandId: brandB,
        effortId: effortB,
        metricKey: "spend",
        rule: "reach",
        period: "month",
        value: "10",
        validFrom: "2026-03-01",
      });
    });
  }, 120_000);

  afterAll(async () => {
    await c?.close();
    await db?.drop();
  });

  for (const sourced of [true, false]) {
    it(`measures an effort across platforms as its blend, with parts (sourced ${sourced})`, async () => {
      const { views } = await progress(A, brand, sourced);
      const spend = views.get(ids.spend ?? "");
      expect(spend).toMatchObject({
        kind: "measured",
        actual: "160",
        cumulative: true,
        parts: [
          { key: "spend@google-ads", value: "100" },
          { key: "spend@meta-ads", value: "60" },
        ],
      });
      expect(isBlendTarget("spend", spend)).toBe(true);
      // An engagement counting only its efforts reads their campaigns, not the brand's.
      expect(views.get(ids.engagementClicks ?? "")).toMatchObject({
        kind: "measured",
        actual: "80",
        parts: [
          { key: "clicks@google-ads", value: "50" },
          { key: "clicks@meta-ads", value: "30" },
        ],
      });
    });

    it(`never measures a store-wide metric for efforts (sourced ${sourced})`, async () => {
      const { views } = await progress(A, brand, sourced);
      const view = views.get(ids.sessions ?? "");
      expect(view).toEqual({ kind: "unmeasured", reason: "not_by_effort" });
      expect(describeProgress(view as never, { metricKey: "sessions" }, "USD")).toMatch(
        /aren't any campaign's/,
      );
      expect(views.get(ids.unlinked ?? "")).toEqual({ kind: "unmeasured", reason: "no_links" });
    });
  }

  it("measures an effort's target on one source as that source", async () => {
    const { views } = await progress(A, brand, true);
    const view = views.get(ids.metaSpend ?? "");
    expect(view).toMatchObject({ kind: "measured", actual: "60" });
    expect(view && "parts" in view ? view.parts : undefined).toBeUndefined();
  });

  it("offers only what efforts can read, and says so", async () => {
    const on = await inWs(A, (tx) => effortMetricChoices(tx, brand, { sourced: true }));
    const keys = on.map((o) => o.value);
    expect(keys).toEqual(expect.arrayContaining(["spend@google-ads", "spend@meta-ads", "spend"]));
    expect(on.find((o) => o.value === "spend")?.group).toBe(EFFORTS_GROUP);
    expect(keys).not.toContain("revenue@shopify");
    expect(keys).not.toContain("sessions");
    expect(keys.some((k) => k.startsWith("blend."))).toBe(false);
    const off = await inWs(A, (tx) => effortMetricChoices(tx, brand, { sourced: false }));
    expect(off.map((o) => o.value)).toContain("spend");
    expect(off.map((o) => o.value)).not.toContain("gross_sales");
  });

  it("reads only the workspace's own efforts", async () => {
    const { views } = await progress(B, brandB, true);
    expect(views.get(ids.b ?? "")).toMatchObject({
      kind: "measured",
      actual: "7",
      parts: [{ key: "spend@meta-ads", value: "7" }],
    });
    // A one-platform effort isn't a blend.
    expect(isBlendTarget("spend", views.get(ids.b ?? ""))).toBe(false);
    // A's targets aren't B's to read.
    expect([...(await progress(B, brandB, true)).views.keys()]).toEqual([ids.b]);
  });
});
