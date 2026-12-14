// Blends (ADR 0042) against a real database: a sum and a ratio of sums over sourced parts, each
// row with its parts; no data, a missing FX rate and a dimension a part lacks; overlap; archived
// blends still answering; the flag; and tenant isolation.
import { randomUUID } from "node:crypto";
import type { BlendInput, QueryRequest } from "@backcast/core";
import {
  adCampaignDaily,
  brands,
  connect,
  connections,
  createBlend,
  customDaily,
  memberships,
  setBlendArchived,
  users,
  workspaces,
  type Connection,
  type ScopedTx,
} from "@backcast/db";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  checkBlend,
  QueryError,
  queryBlendedMetrics,
  runQuery,
  type MetricQuery,
} from "../src/index.ts";

const A = randomUUID();
const B = randomUUID();
const userA = randomUUID();
const userB = randomUUID();
const brand = randomUUID();
const brandB = randomUUID();
const google = randomUUID();
const meta = randomUUID();
const tiktok = randomUUID();
const sheet = randomUUID();
const metaB = randomUUID();
const run = randomUUID();
const now = new Date("2026-03-20T12:00:00Z");
const tz = "America/New_York";

const adRow = (
  workspaceId: string,
  connectionId: string,
  date: string,
  spend: string,
  clicks: number,
  currency = "USD",
) => ({
  workspaceId,
  connectionId,
  date,
  campaignId: `c-${connectionId.slice(0, 4)}`,
  sourceTz: tz,
  currency,
  impressions: clicks * 10,
  clicks,
  spend,
  runId: run,
});

const totalSpend: BlendInput = {
  key: "total_spend",
  label: "Total ad spend",
  direction: "neutral",
  definition: {
    kind: "sum",
    parts: ["spend@google-ads", "spend@meta-ads", "spend@tiktok-ads", "spend@linkedin-ads"],
  },
};
const cpc: BlendInput = {
  key: "blended_cpc",
  label: "Cost per click",
  direction: "down",
  definition: {
    kind: "ratio",
    numerator: ["spend@google-ads", "spend@meta-ads"],
    denominator: ["clicks@google-ads", "clicks@meta-ads"],
    multiplier: 1,
  },
};

describe.runIf(adminUrl)("blends, queried", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let c: Connection;
  const inA = <T>(fn: (tx: ScopedTx) => Promise<T>) => c.tenant.withWorkspace(A, fn);
  const blended = (q: Partial<MetricQuery> & Pick<MetricQuery, "metrics">, workspace = A) =>
    c.tenant.withWorkspace(workspace, (tx) =>
      queryBlendedMetrics(tx, {
        brandId: workspace === A ? brand : brandB,
        from: "2026-03-02",
        to: "2026-03-03",
        granularity: "total",
        now,
        ...q,
      }),
    );
  const request = (r: Partial<QueryRequest> & Pick<QueryRequest, "metrics">): QueryRequest => ({
    brand_id: brand,
    from: "2026-03-02",
    to: "2026-03-03",
    granularity: "total",
    ...r,
  });
  const make = (workspaceId: string, brandId: string, userId: string, blend: BlendInput) =>
    c.tenant.withWorkspace(workspaceId, (tx) =>
      createBlend(tx, { workspaceId, brandId, userId, blend }, checkBlend),
    );

  beforeAll(async () => {
    db = await migratedDatabase("backcast_semantic_blends");
    c = connect(db.appUrl, { max: 2 });
    for (const [user, email] of [
      [userA, "a@example.com"],
      [userB, "b@example.com"],
    ] as const) {
      await c.tenant.withUser(user, (tx) => tx.insert(users).values({ id: user, email }));
    }
    for (const [ws, b, user, ids] of [
      [
        A,
        brand,
        userA,
        [
          [google, "google-ads"],
          [meta, "meta-ads"],
          [tiktok, "tiktok-ads"],
          [sheet, "sheets"],
        ],
      ],
      [B, brandB, userB, [[metaB, "meta-ads"]]],
    ] as const) {
      await c.tenant.withWorkspace(ws, async (tx) => {
        for (const table of ["wh.ad_campaign_daily", "wh.custom_daily"]) {
          await tx.execute(
            sql`select ensure_month_partitions(${table}::regclass, '2026-03-01', '2026-03-31')`,
          );
        }
        await tx
          .insert(workspaces)
          .values({ id: ws, name: ws.slice(0, 8), slug: `w${ws.slice(0, 8)}` });
        await tx.insert(memberships).values({ workspaceId: ws, userId: user, role: "admin" });
        await tx.insert(brands).values({
          workspaceId: ws,
          id: b,
          name: "brand",
          reportingTimeZone: tz,
          reportingCurrency: "USD",
        });
        await tx.insert(connections).values(
          ids.map(([id, provider]) => ({
            workspaceId: ws,
            id,
            brandId: b,
            provider,
            externalAccountId: id,
            name: `${provider} ${id.slice(0, 4)}`,
            accountTimeZone: tz,
          })),
        );
      });
    }
    await inA(async (tx) => {
      await tx.insert(adCampaignDaily).values([
        adRow(A, google, "2026-03-02", "100", 50),
        adRow(A, google, "2026-03-03", "50", 25),
        adRow(A, meta, "2026-03-02", "60", 30),
        adRow(A, meta, "2026-03-03", "20", 10),
        // TikTok bills in euros, and there's no rate for them.
        adRow(A, tiktok, "2026-03-02", "7", 2, "EUR"),
      ]);
      await tx.insert(customDaily).values({
        workspaceId: A,
        connectionId: sheet,
        date: "2026-03-02",
        dimsKey: "",
        metric: "calls",
        label: "Calls",
        sourceTz: tz,
        value: "4",
        runId: run,
      });
    });
    await c.tenant.withWorkspace(B, (tx) =>
      tx.insert(adCampaignDaily).values(adRow(B, metaB, "2026-03-02", "9", 3)),
    );
    await make(A, brand, userA, totalSpend);
    await make(A, brand, userA, cpc);
    // The same key in another workspace, built differently.
    await make(B, brandB, userB, {
      ...cpc,
      definition: { kind: "sum", parts: ["spend@meta-ads"] },
    });
  }, 120_000);

  afterAll(async () => {
    await c?.close();
    await db?.drop();
  });

  it("answers a ratio of sums with its parts, never an average of ratios", async () => {
    const result = await blended({ metrics: ["blend.blended_cpc"] });
    expect(result.rows).toEqual([
      {
        from: "2026-03-02",
        to: "2026-03-03",
        // (150 + 80) over (75 + 40) clicks: 2, where averaging Google's 2 and Meta's 2 would agree
        // only by chance.
        values: { "blend.blended_cpc": "2" },
        parts: {
          "blend.blended_cpc": {
            "spend@google-ads": "150",
            "spend@meta-ads": "80",
            "clicks@google-ads": "75",
            "clicks@meta-ads": "40",
          },
        },
      },
    ]);
    expect(result.blends.map((b) => [b.metric, b.label, b.createdBy])).toEqual([
      ["blend.blended_cpc", "Cost per click", userA],
    ]);
    expect(result.warnings).toEqual([]);
  });

  it("adds the parts with data, shows the empty ones as null, and nulls a sum missing a rate", async () => {
    const result = await blended({ metrics: ["blend.total_spend"], granularity: "day" });
    expect(result.rows).toEqual([
      {
        from: "2026-03-02",
        to: "2026-03-02",
        // TikTok's euros have no rate: the whole sum is null, never a partly converted one.
        values: { "blend.total_spend": null },
        parts: {
          "blend.total_spend": {
            "spend@google-ads": "100",
            "spend@meta-ads": "60",
            "spend@tiktok-ads": null,
            "spend@linkedin-ads": null,
          },
        },
      },
      {
        from: "2026-03-03",
        to: "2026-03-03",
        // TikTok has no rows that day, and the brand has no LinkedIn: no data, not 0.
        values: { "blend.total_spend": "70" },
        parts: {
          "blend.total_spend": {
            "spend@google-ads": "50",
            "spend@meta-ads": "20",
            "spend@tiktok-ads": null,
            "spend@linkedin-ads": null,
          },
        },
      },
    ]);
    expect(result.warnings).toEqual([
      { code: "missing_fx_rate", currency: "EUR", date: "2026-03-02" },
      {
        code: "unbound_metric",
        metric: "spend@linkedin-ads",
        input: "spend",
        reason: "the brand has no linkedin-ads connection in reports",
      },
    ]);
  });

  it("splits by platform into the parts, and by connection", async () => {
    const byPlatform = await blended({ metrics: ["blend.blended_cpc"], groupBy: "platform" });
    expect(byPlatform.rows.map((r) => [r.dimensions, r.values])).toEqual([
      [{ platform: "google-ads" }, { "blend.blended_cpc": "2" }],
      [{ platform: "meta-ads" }, { "blend.blended_cpc": "2" }],
    ]);
    const byConnection = await blended({
      metrics: ["blend.blended_cpc", "spend@google-ads"],
      groupBy: "connection",
    });
    expect(new Map(byConnection.rows.map((r) => [r.dimensions?.connection, r.values]))).toEqual(
      new Map([
        [google, { "blend.blended_cpc": "2", "spend@google-ads": "150" }],
        [meta, { "blend.blended_cpc": "2", "spend@google-ads": null }],
      ]),
    );
    expect(byConnection.sources.map((s) => s.key)).toEqual(["google-ads", "meta-ads"]);
  });

  it("is null where a part can't split by a dimension, naming the part", async () => {
    await make(A, brand, userA, {
      key: "contacts",
      label: "Clicks and calls",
      direction: "up",
      definition: { kind: "sum", parts: ["clicks@google-ads", `custom.calls@${sheet}`] },
    });
    const result = await blended({ metrics: ["blend.contacts"], groupBy: "campaign_name" });
    expect(result.rows.every((r) => r.values["blend.contacts"] === null)).toBe(true);
    expect(result.warnings).toContainEqual({
      code: "not_by_dimension",
      metric: "blend.contacts",
      input: `custom.calls@${sheet}`,
      dimension: "campaign_name",
    });
    // Ungrouped, it adds them: a sheet's calls are counts, as clicks are.
    const total = await blended({ metrics: ["blend.contacts"] });
    expect(total.rows[0]?.values).toEqual({ "blend.contacts": "79" });
  });

  it("warns of overlap only when a sum adds more than one platform's own claims", async () => {
    await make(A, brand, userA, {
      key: "claimed",
      label: "Conversions claimed",
      direction: "up",
      definition: { kind: "sum", parts: ["ad_conversions@google-ads", "ad_conversions@meta-ads"] },
    });
    const result = await blended({ metrics: ["blend.claimed", "blend.total_spend"] });
    expect(result.warnings.filter((w) => w.code === "attribution_overlap")).toEqual([
      {
        code: "attribution_overlap",
        metric: "blend.claimed",
        providers: ["google-ads", "meta-ads"],
      },
    ]);
  });

  it("still answers an archived blend, and refuses one the brand doesn't have", async () => {
    const id = (await blended({ metrics: ["blend.blended_cpc"] })).blends[0]?.id ?? "";
    await inA((tx) => setBlendArchived(tx, id, userA, true));
    try {
      const archived = await blended({ metrics: ["blend.blended_cpc"] });
      expect(archived.rows[0]?.values).toEqual({ "blend.blended_cpc": "2" });
      expect(archived.blends[0]?.archivedAt).toBeInstanceOf(Date);
    } finally {
      await inA((tx) => setBlendArchived(tx, id, userA, false));
    }
    await expect(blended({ metrics: ["blend.nothing"] })).rejects.toMatchObject({
      reason: "invalid",
    });
  });

  it("reads only its own workspace's blends and data", async () => {
    // B's blend of the same key is B's own sum of its Meta spend.
    const fromB = await blended({ metrics: ["blend.blended_cpc"] }, B);
    expect(fromB.rows[0]?.values).toEqual({ "blend.blended_cpc": "9" });
    // A's brand from B: no such brand there, so no blends either.
    await expect(
      c.tenant.withWorkspace(B, (tx) =>
        queryBlendedMetrics(tx, {
          brandId: brand,
          metrics: ["blend.total_spend"],
          from: "2026-03-02",
          to: "2026-03-03",
          granularity: "total",
          now,
        }),
      ),
    ).rejects.toMatchObject({ reason: "not_found" });
  });

  it("answers through runQuery with parts, meta.blends and meta.sources, behind the flag", async () => {
    const asked = request({ metrics: ["blend.blended_cpc"], compare: "previous_period" });
    await expect(inA((tx) => runQuery(tx, asked, { now }))).rejects.toThrow(/aren't turned on/);
    await expect(
      inA((tx) =>
        runQuery(tx, request({ metrics: ["blend.blended_cpc", "spend"] }), {
          now,
          sourcedMetrics: true,
        }),
      ),
    ).rejects.toThrow(/or as a blend/);
    const answer = await inA((tx) => runQuery(tx, asked, { now, sourcedMetrics: true }));
    expect(answer.rows[0]?.values).toEqual({ "blend.blended_cpc": "2" });
    expect(answer.rows[0]?.parts?.["blend.blended_cpc"]?.["spend@meta-ads"]).toBe("80");
    // The days before have no rows: each part is no data, so the blend is too.
    expect(answer.compare_rows?.[0]?.values).toEqual({ "blend.blended_cpc": null });
    expect(answer.meta.blends).toEqual([
      {
        key: "blend.blended_cpc",
        id: expect.any(String),
        label: "Cost per click",
        direction: "down",
        definition: cpc.definition,
        template_key: null,
        archived_at: null,
        created_at: expect.any(String),
        updated_at: expect.any(String),
      },
    ]);
    expect(answer.meta.sources?.map((s) => s.key)).toEqual(["google-ads", "meta-ads"]);
  });
});
