// Targets on efforts, measured (ADR 0042, items 60 to 64): an effort's target and an engagement's
// counting only its efforts read the efforts' linked campaigns; one source reads as itself, a bare
// key across platforms is the efforts' blend with each platform's part; a store-wide metric is
// never measured for efforts; the form offers only what efforts can read. A bare key on efforts is
// never refused as `source_required`, though the same key on the whole brand is (ADR 0042, item 64).
// Another workspace's efforts are never read.
import { randomUUID } from "node:crypto";
import {
  adCampaignDaily,
  brands,
  connect,
  connections,
  effortLinks,
  efforts,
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
  type TargetSummary,
  type TargetVersion,
} from "@backcast/goals";
import { brandServices } from "@backcast/semantic";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { EFFORTS_GROUP } from "../lib/effort-note.ts";
import { effortMetricChoices, loadTargetProgress } from "../lib/target-progress.ts";
import { describeProgress, effortKeyAllowed, newTargetForm } from "../lib/targets.ts";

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
    expect(effortKeyAllowed("spend")).toBe(true);
    expect(effortKeyAllowed("delivered")).toBe(true);
    expect(effortKeyAllowed("gross_sales")).toBe(false);
    expect(effortKeyAllowed("sessions")).toBe(false);
    expect(effortKeyAllowed("blend.total_ad_spend")).toBe(false);
    expect(effortKeyAllowed("spend@meta-ads")).toBe(true);
    expect(effortKeyAllowed("revenue@meta-ads")).toBe(true);
    expect(effortKeyAllowed("revenue@shopify")).toBe(false);
    // A paired rate can't be added across platforms; on one source it's fine.
    expect(effortKeyAllowed("cost_per_video_view")).toBe(false);
    expect(effortKeyAllowed("cost_per_video_view@meta-ads")).toBe(true);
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
  const progress = (ws: string, b: string) =>
    inWs(ws, async (tx) => {
      const targets = await listTargets(tx, b, { reader: "internal", day: today });
      const history = new Map<string, TargetVersion[]>();
      for (const t of targets) {
        history.set(t.id, await listTargetVersions(tx, b, t.id, { reader: "internal" }));
      }
      const views = await loadTargetProgress(tx, b, targets, () => dates, history, {
        today,
        now,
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
      // The same bare key on the whole engagement (not its efforts) adds two sources: refused.
      ids.engagementSpend = await createTarget(tx, {
        workspaceId: A,
        brandId: brand,
        engagementId: engagement,
        metricKey: "spend",
        rule: "reach",
        period: "month",
        value: "320",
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

  it("measures an effort across platforms as its blend, with parts", async () => {
    const { views } = await progress(A, brand);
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

  it("names each source a target with no source in its key reads (ADR 0062)", async () => {
    const user = randomUUID();
    await c.tenant.withUser(user, (tx) =>
      tx.insert(users).values({ id: user, email: "member@example.com" }),
    );
    await inWs(A, (tx) =>
      tx.insert(memberships).values({ workspaceId: A, userId: user, role: "member" }),
    );
    const { goals } = brandServices({ tenant: c.tenant, now: () => now, onError: () => {} });
    const [answer] = await goals.progress({
      workspaceId: A,
      userId: user,
      brandIds: [brand],
      range: { from: "2026-03-01", to: today },
      reader: "internal",
    });
    if (!answer?.ok) throw new Error("the brand wasn't answered");
    const both = [
      { key: "google-ads", name: "Google Ads" },
      { key: "meta-ads", name: "Meta Ads" },
    ];
    const byId = new Map(answer.targets.map((t) => [t.targetId, t]));
    expect(byId.get(ids.engagementClicks ?? "")).toMatchObject({ actual: "80", sources: both });
    expect(byId.get(ids.engagementSpend ?? "")).toMatchObject({
      actual: null,
      unmeasured: "source_required",
      sources: both,
    });
  });

  it("never refuses a bare key on efforts as source_required, as it does on the brand", async () => {
    const { views } = await progress(A, brand);
    // On efforts, the bare key is the efforts' own, read through the effort scope.
    for (const id of [ids.spend, ids.engagementClicks]) {
      const view = views.get(id ?? "");
      expect(view?.kind).toBe("measured");
      expect(view).not.toMatchObject({ reason: "source_required" });
    }
    // On the whole engagement, the same bare key adds Google Ads and Meta Ads: not measured.
    expect(views.get(ids.engagementSpend ?? "")).toEqual({
      kind: "unmeasured",
      reason: "source_required",
      sources: ["google-ads", "meta-ads"],
    });
  });

  it("never measures a store-wide metric for efforts", async () => {
    const { views } = await progress(A, brand);
    const view = views.get(ids.sessions ?? "");
    expect(view).toEqual({ kind: "unmeasured", reason: "not_by_effort" });
    expect(describeProgress(view as never, { metricKey: "sessions" }, "USD")).toMatch(
      /aren't any campaign's/,
    );
    expect(views.get(ids.unlinked ?? "")).toEqual({ kind: "unmeasured", reason: "no_links" });
  });

  it("measures an effort's target on one source as that source", async () => {
    const { views } = await progress(A, brand);
    const view = views.get(ids.metaSpend ?? "");
    expect(view).toMatchObject({ kind: "measured", actual: "60" });
    expect(view && "parts" in view ? view.parts : undefined).toBeUndefined();
  });

  it("offers only what efforts can read, and says so", async () => {
    const choices = await inWs(A, (tx) => effortMetricChoices(tx, brand));
    const keys = choices.map((o) => o.value);
    expect(keys).toEqual(expect.arrayContaining(["spend@google-ads", "spend@meta-ads", "spend"]));
    expect(choices.find((o) => o.value === "spend")?.group).toBe(EFFORTS_GROUP);
    expect(keys).not.toContain("revenue@shopify");
    expect(keys).not.toContain("sessions");
    expect(keys).not.toContain("gross_sales");
    expect(keys.some((k) => k.startsWith("blend."))).toBe(false);
  });

  it("reads only the workspace's own efforts", async () => {
    const { views } = await progress(B, brandB);
    expect(views.get(ids.b ?? "")).toMatchObject({
      kind: "measured",
      actual: "7",
      parts: [{ key: "spend@meta-ads", value: "7" }],
    });
    // A one-platform effort isn't a blend.
    // A's targets aren't B's to read.
    expect([...(await progress(B, brandB)).views.keys()]).toEqual([ids.b]);
  });
});
